// Roles and what each may do in a workspace (Phase 4). One fixed matrix, used by every internal API route and by
// the UI to hide what a role can't do. No server imports.

export const ROLES = ["owner", "admin", "editor", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = { owner: "Owner", admin: "Admin", editor: "Editor", viewer: "Viewer" };
export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: "Everything, including billing, single sign-on and deleting the workspace.",
  admin: "Everything except billing and SSO: credentials, API keys, members and invites.",
  editor: "Builds and runs flows, tools, document stores, variables and evaluations. Uses credentials but can't add or remove them.",
  viewer: "Sees flows, runs and conversations. Can't run, change or delete anything.",
};

export const PERMISSIONS = [
  "workspace:read",
  "flows:write",
  "flows:run",
  "resources:write",
  "credentials:manage",
  "apikeys:manage",
  "members:manage",
  "workspace:manage",
  "audit:read",
  "billing:manage",
  "sso:manage",
  "workspace:delete",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const VIEWER: Permission[] = ["workspace:read"];
const EDITOR: Permission[] = [...VIEWER, "flows:write", "flows:run", "resources:write"];
const ADMIN: Permission[] = [...EDITOR, "credentials:manage", "apikeys:manage", "members:manage", "workspace:manage", "audit:read"];
const OWNER: Permission[] = [...ADMIN, "billing:manage", "sso:manage", "workspace:delete"];

const MATRIX: Record<Role, ReadonlySet<Permission>> = {
  owner: new Set(OWNER),
  admin: new Set(ADMIN),
  editor: new Set(EDITOR),
  viewer: new Set(VIEWER),
};

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

export function can(role: Role | undefined | null, permission: Permission): boolean {
  return Boolean(role && MATRIX[role]?.has(permission));
}

export function permissionsOf(role: Role): Permission[] {
  return PERMISSIONS.filter((permission) => MATRIX[role].has(permission));
}

/** Roles someone may give out: admins can't make owners or other admins' equals above themselves. */
export function assignableRoles(actor: Role): Role[] {
  if (actor === "owner") return ["admin", "editor", "viewer"];
  if (actor === "admin") return ["admin", "editor", "viewer"];
  return [];
}

/** Whether `actor` may change or remove a member who has `target`. Nobody changes the owner here. */
export function canManageMember(actor: Role, target: Role): boolean {
  if (target === "owner") return false;
  return can(actor, "members:manage");
}
