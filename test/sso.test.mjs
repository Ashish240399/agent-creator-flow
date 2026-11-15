import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, SignJWT, createLocalJWKSet, exportJWK } from "jose";
import { installFakeMongo } from "./fake-mongo.mjs";

process.env.APP_SESSION_SECRET = "x".repeat(40);
process.env.CREDENTIALS_ENCRYPTION_KEY = "y".repeat(40);
const collections = installFakeMongo();
const { registerAccount, authenticateAccount } = await import("../src/lib/server/accounts.ts");
const billing = await import("../src/lib/server/billing.ts");
const sso = await import("../src/lib/server/sso.ts");
const { resolveMembership } = await import("../src/lib/server/workspaces.ts");

const ISSUER = "https://idp.example.com";
const ORIGIN = "https://app.example.com";
const { privateKey, publicKey } = await generateKeyPair("RS256");
const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };

/** A tiny identity provider: discovery, a token endpoint that returns `idToken`, DNS answers per name. */
const idp = { dns: {}, idToken: null, tokenRequests: [] };
sso.ssoDeps.resolveTxt = async (name) => { if (!idp.dns[name]) throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" }); return idp.dns[name]; };
sso.ssoDeps.jwks = () => createLocalJWKSet({ keys: [jwk] });
sso.ssoDeps.fetch = async (url, init) => {
  if (url === `${ISSUER}/.well-known/openid-configuration`) {
    return Response.json({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/token`, jwks_uri: `${ISSUER}/jwks`, token_endpoint_auth_methods_supported: ["client_secret_basic"] });
  }
  if (url === `${ISSUER}/token`) {
    idp.tokenRequests.push({ headers: init.headers, body: new URLSearchParams(String(init.body)) });
    return Response.json({ id_token: idp.idToken, access_token: "a" });
  }
  return new Response("not found", { status: 404 });
};

const idToken = (claims, options = {}) => new SignJWT({ email_verified: true, ...claims })
  .setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(options.issuer ?? ISSUER).setAudience(options.audience ?? "client-1")
  .setSubject("idp-user-1").setIssuedAt().setExpirationTime("5m").sign(privateKey);

async function sessionOf(claims, workspaceId = claims.workspaceId) {
  const membership = await resolveMembership(claims.userId, workspaceId);
  return { ...claims, workspaceId: membership.workspaceId, role: membership.role };
}

async function setup({ plan = "business" } = {}) {
  collections.clear(); idp.dns = {}; idp.tokenRequests = [];
  const owner = await registerAccount({ name: "Olga", email: "olga@acme.test", password: "password-123" });
  if (plan) await billing.saveBillingAccount(owner.userId, { plan, status: "active" });
  const session = await sessionOf(owner);
  return { owner, session };
}

async function connected(options = {}) {
  const { owner, session } = await setup();
  await sso.saveSsoConnection(session, { issuer: `${ISSUER}/`, clientId: "client-1", clientSecret: "s3cret", defaultRole: "viewer", ...options });
  const added = await sso.addSsoDomain(session, "Acme.test");
  const record = added.domains[0];
  idp.dns[record.txtName] = [[record.txtValue.slice(0, 10), record.txtValue.slice(10)]];
  await sso.verifySsoDomain(session, "acme.test");
  return { owner, session };
}

/** Runs the browser part: start, then the provider redirects back with a code and our state. */
async function signIn(email, claims) {
  const { redirectUrl, stateCookie } = await sso.startSsoSignIn(email, ORIGIN);
  const url = new URL(redirectUrl);
  idp.idToken = await idToken({ email, nonce: url.searchParams.get("nonce"), name: "Ed Example", ...claims });
  return { url, result: sso.finishSsoSignIn({ code: "code-1", state: url.searchParams.get("state"), stateCookie, origin: ORIGIN }) };
}

test("setting up: owner only, Business plan only; the secret is stored encrypted and never shown", async () => {
  const { session } = await setup({ plan: null });
  await assert.rejects(sso.saveSsoConnection(session, { issuer: ISSUER, clientId: "c", clientSecret: "s" }), (error) => error.status === 402);
  await billing.saveBillingAccount(session.userId, { plan: "business", status: "active" });
  await assert.rejects(sso.saveSsoConnection(session, { issuer: "http://idp.example.com", clientId: "c", clientSecret: "s" }), /HTTPS/);
  const saved = await sso.saveSsoConnection(session, { issuer: `${ISSUER}/`, clientId: "client-1", clientSecret: "s3cret" });
  assert.equal(saved.issuer, ISSUER);
  assert.equal(saved.hasClientSecret, true);
  assert.ok(!("clientSecret" in saved));
  assert.ok(!JSON.stringify(collections.get("sso_connections").docs).includes("s3cret"));
  const kept = await sso.saveSsoConnection(session, { issuer: ISSUER, clientId: "client-1", clientSecret: "" });
  assert.equal(kept.hasClientSecret, true, "a blank secret keeps the saved one");
  await assert.rejects(sso.saveSsoConnection({ ...session, role: "admin" }, { issuer: ISSUER, clientId: "c" }), /Only the workspace owner/);
});

test("a domain routes sign-ins only after its DNS TXT record is found, and only for one workspace", async () => {
  const { session } = await setup();
  await sso.saveSsoConnection(session, { issuer: ISSUER, clientId: "client-1", clientSecret: "s" });
  const added = await sso.addSsoDomain(session, "@ACME.test");
  assert.equal(added.domains[0].domain, "acme.test");
  assert.equal(await sso.connectionForEmail("ed@acme.test"), null, "unverified domains do nothing");
  await assert.rejects(sso.verifySsoDomain(session, "acme.test"), /No TXT record/);
  idp.dns["_agent-creator.acme.test"] = [["wrong"]];
  await assert.rejects(sso.verifySsoDomain(session, "acme.test"), /No TXT record/);
  idp.dns["_agent-creator.acme.test"] = [[added.domains[0].txtValue]];
  const verified = await sso.verifySsoDomain(session, "acme.test");
  assert.equal(verified.domains[0].verified, true);
  assert.ok(await sso.connectionForEmail("Ed@Acme.test"));
  assert.throws(() => sso.cleanDomain("not a domain"), /domain like/);

  const other = await registerAccount({ name: "Mallory", email: "m@evil.test", password: "password-123" });
  await billing.saveBillingAccount(other.userId, { plan: "business", status: "active" });
  const otherSession = await sessionOf(other);
  await sso.saveSsoConnection(otherSession, { issuer: ISSUER, clientId: "c2", clientSecret: "s" });
  await sso.addSsoDomain(otherSession, "acme.test");
  await assert.rejects(sso.verifySsoDomain(otherSession, "acme.test"), /already verified for another workspace/);
});

test("signing in: PKCE and nonce, the secret sent to the token endpoint, a new account joins with the default role", async () => {
  const { owner } = await connected();
  const { url, result } = await signIn("ed@acme.test");
  assert.equal(url.origin + url.pathname, `${ISSUER}/authorize`);
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("redirect_uri"), `${ORIGIN}/api/auth/sso/callback`);
  const claims = await result;
  assert.equal(claims.email, "ed@acme.test");
  assert.equal(claims.workspaceId, owner.workspaceId);
  assert.equal((await sessionOf(claims, owner.workspaceId)).role, "viewer");
  const request = idp.tokenRequests[0];
  assert.equal(request.headers.Authorization, `Basic ${Buffer.from("client-1:s3cret").toString("base64")}`);
  assert.ok(request.body.get("code_verifier").length >= 43);
  await assert.rejects(authenticateAccount({ email: "ed@acme.test", password: "anything-at-all" }), /incorrect/, "the new account has no usable password");
  // A second sign-in reuses the account.
  const again = await (await signIn("ed@acme.test")).result;
  assert.equal(again.userId, claims.userId);
});

test("signing in is refused for a bad token, the wrong nonce, state, audience or domain, or an unverified email", async () => {
  await connected();
  const start = async () => {
    const { redirectUrl, stateCookie } = await sso.startSsoSignIn("ed@acme.test", ORIGIN);
    return { url: new URL(redirectUrl), stateCookie };
  };
  let { url, stateCookie } = await start();
  const finish = (state = url.searchParams.get("state"), cookie = stateCookie) => sso.finishSsoSignIn({ code: "c", state, stateCookie: cookie, origin: ORIGIN });
  idp.idToken = await idToken({ email: "ed@acme.test", nonce: "someone-else" });
  await assert.rejects(finish(), /does not belong to this sign-in/);
  idp.idToken = await idToken({ email: "ed@acme.test", nonce: url.searchParams.get("nonce") }, { audience: "other-client" });
  await assert.rejects(finish(), /could not be verified/);
  idp.idToken = await idToken({ email: "ed@acme.test", nonce: url.searchParams.get("nonce") }, { issuer: "https://evil.test" });
  await assert.rejects(finish(), /could not be verified/);
  idp.idToken = await idToken({ email: "ed@other.test", nonce: url.searchParams.get("nonce") });
  await assert.rejects(finish(), /not in a domain this sign-in covers/);
  idp.idToken = await idToken({ email: "ed@acme.test", nonce: url.searchParams.get("nonce"), email_verified: false });
  await assert.rejects(finish(), /not verified/);
  await assert.rejects(finish("forged-state"), /could not be matched/);
  await assert.rejects(finish(undefined, "not-a-cookie"), /expired/);
  await assert.rejects(sso.finishSsoSignIn({ code: null, state: null, error: "access_denied", origin: ORIGIN }), /refused the sign-in \(access_denied\)/);
  await assert.rejects(sso.startSsoSignIn("ed@unknown.test", ORIGIN), /isn't set up/);
});

test("an existing account in the domain joins the workspace; Require SSO shuts password sign-in and sign-up", async () => {
  const { owner, session } = await connected();
  const ed = await registerAccount({ name: "Ed", email: "ed@acme.test", password: "password-123" });
  const claims = await (await signIn("ed@acme.test")).result;
  assert.equal(claims.userId, ed.userId);
  assert.equal((await sessionOf(claims, owner.workspaceId)).role, "viewer");
  await sso.saveSsoConnection(session, { issuer: ISSUER, clientId: "client-1", requireSso: true, defaultRole: "viewer" });
  await assert.rejects(authenticateAccount({ email: "ed@acme.test", password: "password-123" }), /requires single sign-on/);
  await assert.rejects(registerAccount({ name: "New", email: "new@acme.test", password: "password-123" }), /requires single sign-on/);
  await assert.rejects(authenticateAccount({ email: "ed@acme.test", password: "wrong-password" }), /incorrect/, "a wrong password doesn't reveal that the domain uses SSO");
  const ownerSignIn = await authenticateAccount({ email: "olga@acme.test", password: "password-123" });
  assert.equal(ownerSignIn.userId, owner.userId, "the connection's owner keeps a password, so a broken provider can't lock everyone out");
});
