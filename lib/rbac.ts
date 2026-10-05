/**
 * Role-based access control. One place defines who can do what, so the
 * matrix is reviewable at a glance (and is what the Users page and the
 * trust documentation describe).
 *
 * Design intent — separation of duties:
 *  - admin     configures governance (policies, tools, keys, users) but can
 *              NOT approve held actions. The person who writes the rules
 *              should not also be the one waving exceptions through.
 *  - approver  decides held actions, but cannot change policies or users.
 *  - auditor   read-only access to evidence: events, audit log, approvals.
 *  - viewer    aggregate dashboard only; prompts and responses are redacted.
 */

export const ROLES = ["admin", "approver", "auditor", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  "dashboard:view",
  "events:read_content",
  "console:use",
  "approvals:read",
  "approvals:decide",
  "policies:read",
  "policies:write",
  "tools:read",
  "tools:write",
  "keys:manage",
  "users:manage",
  "audit:read",
  "governance:read_raw",
  "simulator:use",
  "retention:purge",
  "demo:reset",
  "assets:read",
  "assets:write",
  "connectors:sync",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const MATRIX: Record<Role, readonly Permission[]> = {
  admin: [
    "dashboard:view",
    "events:read_content",
    "console:use",
    "approvals:read",
    "policies:read",
    "policies:write",
    "tools:read",
    "tools:write",
    "keys:manage",
    "users:manage",
    "audit:read",
    "governance:read_raw",
    "simulator:use",
    "retention:purge",
    "demo:reset",
    "assets:read",
    "assets:write",
    "connectors:sync",
  ],
  approver: [
    "dashboard:view",
    "console:use",
    "approvals:read",
    "approvals:decide",
    "policies:read",
    "tools:read",
    "governance:read_raw",
    "assets:read",
  ],
  auditor: [
    "dashboard:view",
    "events:read_content",
    "console:use",
    "approvals:read",
    "policies:read",
    "tools:read",
    "audit:read",
    "governance:read_raw",
    "simulator:use",
    "assets:read",
  ],
  viewer: ["dashboard:view"],
};

/**
 * The only permissions the shared ADMIN_KEY may still exercise once
 * REQUIRE_LOGIN=true. Everything a human does must go through a named
 * account; the key remains only for unattended jobs such as a scheduled
 * retention purge.
 */
export const SERVICE_PERMISSIONS: readonly Permission[] = ["retention:purge"];

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

export function can(role: Role, permission: Permission): boolean {
  return MATRIX[role].includes(permission);
}

export function permissionsFor(role: Role): readonly Permission[] {
  return MATRIX[role];
}

export const ROLE_INFO: Record<Role, { label: string; summary: string }> = {
  admin: {
    label: "Admin",
    summary: "Configures policies, tools, keys and users. Cannot approve held actions.",
  },
  approver: {
    label: "Approver",
    summary: "Reviews and decides held actions. Cannot change policies or users.",
  },
  auditor: {
    label: "Auditor",
    summary: "Read-only access to events, approvals and the audit log.",
  },
  viewer: {
    label: "Viewer",
    summary: "Aggregate dashboard only. Prompts and responses are hidden.",
  },
};
