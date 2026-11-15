import "server-only";

// Single sign-on with OpenID Connect (Phase 4). A workspace owner on the Business plan connects their identity
// provider (Google Workspace, Microsoft Entra ID, Okta, Auth0, ...) and proves they own an email domain with a DNS
// TXT record. People with an email in a verified domain then sign in through that provider: authorization code
// flow with PKCE, state and nonce, and an ID token checked against the provider's keys. Their first sign-in
// creates the account (or adds an existing one) as a member of the connection's workspace.

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { resolveTxt } from "node:dns/promises";
import bcrypt from "bcryptjs";
import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTPayload } from "jose";
import { isRole, type Role } from "@/lib/agentflow/permissions";
import { planHasSso } from "@/lib/agentflow/plans";
import { recordAudit } from "@/lib/server/audit";
import { checkSeatQuota, planOf } from "@/lib/server/billing";
import { AppError, requireEnvironment } from "@/lib/server/errors";
import { getDatabase } from "@/lib/server/mongo";
import { limitedResponseText, publicFetch, publicHttpsUrl } from "@/lib/server/safe-outbound";
import type { Session, SessionClaims } from "@/lib/server/session";
import { decrypt, encrypt } from "@/lib/server/workspace-resources";
import { getWorkspace, workspaceCollections } from "@/lib/server/workspaces";

export type SsoDomain = { domain: string; token: string; verifiedAt?: Date };
export type SsoConnection = {
  id: string;
  workspaceId: string;
  ownerId: string;
  issuer: string;
  clientId: string;
  clientSecret: string; // encrypted
  domains: SsoDomain[];
  defaultRole: Exclude<Role, "owner">;
  /** Turns off password sign-in and sign-up for verified domains. */
  requireSso: boolean;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type SsoConnectionView = Omit<SsoConnection, "clientSecret" | "domains" | "createdAt" | "updatedAt"> & {
  hasClientSecret: boolean;
  domains: { domain: string; verified: boolean; txtName: string; txtValue: string }[];
};

const TXT_PREFIX = "agent-creator-verify=";
const STATE_TTL_SECONDS = 600;
export const SSO_STATE_COOKIE = "agent_builder_sso";

/** Swappable in tests. */
export const ssoDeps = {
  resolveTxt: (name: string) => resolveTxt(name),
  fetch: (url: string, init?: RequestInit) => publicFetch(url, init),
  jwks: (url: string) => createRemoteJWKSet(new URL(url)),
};

async function collection() {
  const items = (await getDatabase()).collection<SsoConnection>("sso_connections");
  await items.createIndex({ workspaceId: 1 }, { unique: true });
  await items.createIndex({ "domains.domain": 1 });
  return items;
}

function forbid(message: string): never { throw new AppError(message, 403); }

export function cleanDomain(value: unknown): string {
  const domain = typeof value === "string" ? value.trim().toLowerCase().replace(/^@/, "") : "";
  if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) throw new AppError("Enter a domain like company.com", 400);
  return domain;
}

export function domainOfEmail(email: string): string {
  return email.trim().toLowerCase().split("@").pop() ?? "";
}

function view(connection: SsoConnection): SsoConnectionView {
  const { clientSecret, domains, createdAt: _created, updatedAt: _updated, ...rest } = connection; // eslint-disable-line @typescript-eslint/no-unused-vars
  return {
    ...rest,
    hasClientSecret: Boolean(clientSecret),
    domains: domains.map((item) => ({ domain: item.domain, verified: Boolean(item.verifiedAt), txtName: `_agent-creator.${item.domain}`, txtValue: `${TXT_PREFIX}${item.token}` })),
  };
}

async function requireOwnerOnBusiness(session: Session): Promise<void> {
  if (session.role !== "owner") forbid("Only the workspace owner can set up single sign-on");
  const plan = await planOf(session.userId);
  if (!planHasSso(plan.id)) throw new AppError(`Single sign-on is part of the Business plan. This workspace is on ${plan.label}.`, 402);
}

export async function getSsoConnection(session: Session): Promise<SsoConnectionView | null> {
  if (session.role !== "owner" && session.role !== "admin") forbid("Only owners and admins can see single sign-on settings");
  const connection = await (await collection()).findOne({ workspaceId: session.workspaceId }, { projection: { _id: 0 } });
  return connection ? view(connection) : null;
}

/** Creates or updates the workspace's connection. A blank client secret keeps the saved one. */
export async function saveSsoConnection(session: Session, input: Record<string, unknown>): Promise<SsoConnectionView> {
  await requireOwnerOnBusiness(session);
  const issuer = publicHttpsUrl(String(input.issuer ?? "").trim().replace(/\/+$/, "")).toString().replace(/\/+$/, "");
  const clientId = String(input.clientId ?? "").trim();
  if (!clientId || clientId.length > 300) throw new AppError("Enter the client ID from your identity provider", 400);
  const secret = typeof input.clientSecret === "string" ? input.clientSecret.trim() : "";
  if (secret.length > 1000) throw new AppError("The client secret is too long", 400);
  const defaultRole = isRole(input.defaultRole) && input.defaultRole !== "owner" ? input.defaultRole : "editor";
  const items = await collection();
  const existing = await items.findOne({ workspaceId: session.workspaceId });
  if (!existing && !secret) throw new AppError("Enter the client secret from your identity provider", 400);
  const now = new Date();
  const record: SsoConnection = {
    id: existing?.id ?? randomUUID(),
    workspaceId: session.workspaceId,
    ownerId: session.userId,
    issuer,
    clientId,
    clientSecret: secret ? encrypt(secret) : existing!.clientSecret,
    domains: existing?.domains ?? [],
    defaultRole,
    requireSso: input.requireSso === true,
    enabled: input.enabled !== false,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  await items.updateOne({ workspaceId: session.workspaceId }, { $set: record }, { upsert: true });
  await recordAudit(session, "sso.update", issuer, { enabled: record.enabled, requireSso: record.requireSso, defaultRole: record.defaultRole, secretChanged: Boolean(secret) });
  return view(record);
}

export async function deleteSsoConnection(session: Session): Promise<void> {
  if (session.role !== "owner") forbid("Only the workspace owner can remove single sign-on");
  await (await collection()).deleteOne({ workspaceId: session.workspaceId });
  await recordAudit(session, "sso.delete", "single sign-on");
}

export async function addSsoDomain(session: Session, rawDomain: unknown): Promise<SsoConnectionView> {
  await requireOwnerOnBusiness(session);
  const domain = cleanDomain(rawDomain);
  const items = await collection();
  const connection = await items.findOne({ workspaceId: session.workspaceId });
  if (!connection) throw new AppError("Save the connection first", 400);
  if (connection.domains.some((item) => item.domain === domain)) return view(connection);
  if (connection.domains.length >= 20) throw new AppError("A connection can have up to 20 domains", 400);
  const domains = [...connection.domains, { domain, token: randomBytes(18).toString("base64url") }];
  await items.updateOne({ workspaceId: session.workspaceId }, { $set: { domains, updatedAt: new Date() } });
  await recordAudit(session, "sso.domain.add", domain);
  return view({ ...connection, domains });
}

export async function removeSsoDomain(session: Session, rawDomain: unknown): Promise<SsoConnectionView> {
  if (session.role !== "owner") forbid("Only the workspace owner can change single sign-on");
  const domain = cleanDomain(rawDomain);
  const items = await collection();
  const connection = await items.findOne({ workspaceId: session.workspaceId });
  if (!connection) throw new AppError("Single sign-on is not set up", 404);
  const domains = connection.domains.filter((item) => item.domain !== domain);
  await items.updateOne({ workspaceId: session.workspaceId }, { $set: { domains, updatedAt: new Date() } });
  await recordAudit(session, "sso.domain.remove", domain);
  return view({ ...connection, domains });
}

/**
 * Checks the domain's TXT record. A domain verified by another connection can't be claimed again: only one
 * workspace routes a domain's sign-ins.
 */
export async function verifySsoDomain(session: Session, rawDomain: unknown): Promise<SsoConnectionView> {
  await requireOwnerOnBusiness(session);
  const domain = cleanDomain(rawDomain);
  const items = await collection();
  const connection = await items.findOne({ workspaceId: session.workspaceId });
  const entry = connection?.domains.find((item) => item.domain === domain);
  if (!connection || !entry) throw new AppError("Add the domain first", 400);
  const claimed = await items.findOne({ workspaceId: { $ne: session.workspaceId }, domains: { $elemMatch: { domain, verifiedAt: { $exists: true } } } });
  if (claimed) throw new AppError(`${domain} is already verified for another workspace`, 409);
  let records: string[][] = [];
  try { records = await ssoDeps.resolveTxt(`_agent-creator.${domain}`); } catch { records = []; }
  const expected = `${TXT_PREFIX}${entry.token}`;
  if (!records.some((parts) => parts.join("") === expected)) {
    throw new AppError(`No TXT record ${expected} found at _agent-creator.${domain} yet. DNS changes can take a while to appear.`, 400);
  }
  const domains = connection.domains.map((item) => (item.domain === domain ? { ...item, verifiedAt: new Date() } : item));
  await items.updateOne({ workspaceId: session.workspaceId }, { $set: { domains, updatedAt: new Date() } });
  await recordAudit(session, "sso.domain.verify", domain);
  return view({ ...connection, domains });
}

/** The enabled connection with a verified domain for this email, if any. */
export async function connectionForEmail(email: string): Promise<SsoConnection | null> {
  const domain = domainOfEmail(email);
  if (!domain) return null;
  const items = await collection();
  const candidates = await items.find({ enabled: true, "domains.domain": domain }, { projection: { _id: 0 } }).toArray();
  return candidates.find((item) => item.domains.some((entry) => entry.domain === domain && entry.verifiedAt)) ?? null;
}

/**
 * Whether password sign-in or sign-up is turned off for this email because its domain requires SSO. The
 * connection's owner keeps their password, so a broken identity provider can't lock everyone out.
 */
export async function passwordBlockedFor(email: string, userId?: string): Promise<boolean> {
  const connection = await connectionForEmail(email);
  return Boolean(connection?.requireSso) && connection?.ownerId !== userId;
}

// ---- The sign-in itself ----

type Discovery = { issuer: string; authorization_endpoint: string; token_endpoint: string; jwks_uri: string; token_endpoint_auth_methods_supported?: string[] };

async function discover(issuer: string): Promise<Discovery> {
  const response = await ssoDeps.fetch(`${issuer}/.well-known/openid-configuration`, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new AppError(`The identity provider's configuration could not be read (HTTP ${response.status})`, 502);
  let document: Discovery;
  try { document = JSON.parse(await limitedResponseText(response, 200_000)); } catch { throw new AppError("The identity provider's configuration is not valid JSON", 502); }
  if (document.issuer?.replace(/\/+$/, "") !== issuer) throw new AppError("The identity provider's issuer does not match the one configured", 502);
  for (const key of ["authorization_endpoint", "token_endpoint", "jwks_uri"] as const) publicHttpsUrl(String(document[key] ?? ""));
  return document;
}

function stateKey(): Uint8Array {
  return new TextEncoder().encode(`sso:${requireEnvironment("APP_SESSION_SECRET")}`);
}

const base64url = (buffer: Buffer) => buffer.toString("base64url");

/** Builds the redirect to the identity provider, and the signed cookie that remembers state, nonce and PKCE. */
export async function startSsoSignIn(email: unknown, origin: string): Promise<{ redirectUrl: string; stateCookie: string }> {
  const address = typeof email === "string" ? email.trim().toLowerCase() : "";
  const connection = address ? await connectionForEmail(address) : null;
  if (!connection) throw new AppError("Single sign-on isn't set up for that email's domain. Sign in with your password.", 404);
  const discovery = await discover(connection.issuer);
  const state = base64url(randomBytes(24));
  const nonce = base64url(randomBytes(24));
  const verifier = base64url(randomBytes(48));
  const challenge = base64url(createHash("sha256").update(verifier).digest());
  const url = new URL(discovery.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: connection.clientId,
    redirect_uri: `${origin}/api/auth/sso/callback`,
    scope: "openid email profile",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    login_hint: address,
  }).toString();
  const stateCookie = await new SignJWT({ state, nonce, verifier, connectionId: connection.id, email: address })
    .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime(`${STATE_TTL_SECONDS}s`).sign(stateKey());
  return { redirectUrl: url.toString(), stateCookie };
}

/** Exchanges the code, checks the ID token, and returns the session claims for the signed-in person. */
export async function finishSsoSignIn(input: { code: string | null; state: string | null; error?: string | null; stateCookie?: string; origin: string }): Promise<SessionClaims> {
  if (input.error) throw new AppError(`The identity provider refused the sign-in (${input.error.slice(0, 100)})`, 401);
  if (!input.code || !input.state || !input.stateCookie) throw new AppError("The sign-in expired or was started in another browser. Try again.", 400);
  let saved: JWTPayload & { state?: string; nonce?: string; verifier?: string; connectionId?: string };
  try { saved = (await jwtVerify(input.stateCookie, stateKey())).payload; } catch { throw new AppError("The sign-in expired. Try again.", 400); }
  if (saved.state !== input.state) throw new AppError("The sign-in could not be matched to this browser. Try again.", 400);
  const connection = await (await collection()).findOne({ id: saved.connectionId, enabled: true });
  if (!connection) throw new AppError("Single sign-on is no longer set up for this domain", 404);
  const discovery = await discover(connection.issuer);

  const body = new URLSearchParams({ grant_type: "authorization_code", code: input.code, redirect_uri: `${input.origin}/api/auth/sso/callback`, code_verifier: String(saved.verifier) });
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
  const secret = decrypt(connection.clientSecret);
  if (discovery.token_endpoint_auth_methods_supported?.includes("client_secret_basic") === false) {
    body.set("client_id", connection.clientId);
    body.set("client_secret", secret);
  } else {
    headers.Authorization = `Basic ${Buffer.from(`${encodeURIComponent(connection.clientId)}:${encodeURIComponent(secret)}`).toString("base64")}`;
  }
  const response = await ssoDeps.fetch(discovery.token_endpoint, { method: "POST", headers, body });
  const text = await limitedResponseText(response, 200_000);
  if (!response.ok) throw new AppError("The identity provider did not accept the sign-in code", 401);
  let tokens: { id_token?: string };
  try { tokens = JSON.parse(text); } catch { throw new AppError("The identity provider's answer is not valid JSON", 502); }
  if (!tokens.id_token) throw new AppError("The identity provider sent no ID token", 401);

  let claims: JWTPayload & { email?: string; email_verified?: boolean | string; nonce?: string; name?: string };
  try {
    claims = (await jwtVerify(tokens.id_token, ssoDeps.jwks(discovery.jwks_uri), { issuer: discovery.issuer, audience: connection.clientId, clockTolerance: 60 })).payload;
  } catch {
    throw new AppError("The identity provider's ID token could not be verified", 401);
  }
  if (claims.nonce !== saved.nonce) throw new AppError("The ID token does not belong to this sign-in", 401);
  const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
  if (!email) throw new AppError("The identity provider did not share an email address. Add the email scope or claim.", 401);
  if (claims.email_verified === false || claims.email_verified === "false") throw new AppError("The identity provider says this email is not verified", 401);
  if (!connection.domains.some((entry) => entry.verifiedAt && entry.domain === domainOfEmail(email))) {
    throw new AppError(`${email} is not in a domain this sign-in covers`, 403);
  }
  const name = typeof claims.name === "string" && claims.name.trim() ? claims.name.trim().slice(0, 80) : email.split("@")[0];
  return provisionSsoUser(connection, email, name);
}

/** Finds or creates the account, and makes sure it is a member of the connection's workspace. */
async function provisionSsoUser(connection: SsoConnection, email: string, name: string): Promise<SessionClaims> {
  const db = await getDatabase();
  const users = db.collection<{ id: string; email: string; name: string; passwordHash: string; workspaceId: string; createdAt: Date; sso?: boolean }>("users");
  const workspace = await getWorkspace(connection.workspaceId);
  if (!workspace) throw new AppError("The workspace for this sign-in no longer exists", 404);
  const existing = await users.findOne({ email }, { projection: { _id: 0, id: 1 } });
  const { memberships } = await workspaceCollections();
  const member = existing ? await memberships.findOne({ workspaceId: workspace.id, userId: existing.id }) : null;
  if (!member) await checkSeatQuota(workspace, email);
  let userId = existing?.id;
  if (!userId) {
    // No password: this account signs in through the identity provider. A random hash keeps password sign-in shut.
    userId = randomUUID();
    await users.insertOne({ id: userId, email, name, passwordHash: await bcrypt.hash(randomBytes(32).toString("hex"), 10), workspaceId: workspace.id, createdAt: new Date(), sso: true });
  }
  if (!member) await memberships.insertOne({ workspaceId: workspace.id, userId, role: connection.defaultRole, createdAt: new Date() });
  return { userId, email, workspaceId: workspace.id };
}
