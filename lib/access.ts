import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthorized } from "./adminAuth";
import { Permission, Role, SERVICE_PERMISSIONS, can } from "./rbac";
import { readSessionToken, validateSession } from "./sessions";
import type { UserRecord } from "./users";

/**
 * The single gate every admin-scope route calls. Two ways in:
 *
 *  1. A logged-in user (session cookie). The user's ROLE must grant the
 *     permission. This is the path humans take, and the only one that
 *     produces an attributable identity.
 *  2. The legacy shared ADMIN_KEY header. Kept so existing setups, scripts
 *     and tests keep working. With REQUIRE_LOGIN=true it is restricted to
 *     SERVICE_PERMISSIONS (e.g. a scheduled retention purge), so a leaked
 *     shared key can no longer approve, reconfigure, or read prompts.
 */

export interface Actor {
  type: "user" | "admin_key";
  /** Stable identifier for logs and attribution — the user's email, or "admin-key". */
  label: string;
  name: string;
  role: Role;
  clientId: string | null;
  user?: UserRecord;
}

export type AccessResult = { ok: true; actor: Actor } | { ok: false; response: NextResponse };

export function requireLogin(): boolean {
  return process.env.REQUIRE_LOGIN === "true";
}

export function demoMode(): boolean {
  return process.env.DEMO_MODE === "true";
}

function userToActor(user: UserRecord): Actor {
  return { type: "user", label: user.email, name: user.name, role: user.role, clientId: user.clientId, user };
}

/**
 * Rejects cross-site form posts that ride on the session cookie. SameSite=Lax
 * already blocks the cookie on cross-site POSTs in modern browsers; this is a
 * second layer for older ones.
 */
function sameOriginOk(req: NextRequest): boolean {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return true;
  const origin = req.headers.get("origin");
  if (!origin) return true;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  const allowed = [req.headers.get("host"), req.headers.get("x-forwarded-host")].filter(Boolean);
  return allowed.includes(originHost);
}

/** The logged-in user for this request, or null. Does not check any permission. */
export async function getSessionActor(req: NextRequest): Promise<Actor | null> {
  const token = readSessionToken(req);
  if (!token) return null;
  const user = await validateSession(token);
  return user ? userToActor(user) : null;
}

function legacyActor(req: NextRequest, permission: Permission): Actor | null {
  if (requireLogin()) {
    if (!SERVICE_PERMISSIONS.includes(permission)) return null;
    if (!process.env.ADMIN_KEY) return null;
  }
  if (!isAdminAuthorized(req)) return null;
  return { type: "admin_key", label: "admin-key", name: "Admin key", role: "admin", clientId: null };
}

export async function authorize(req: NextRequest, permission: Permission): Promise<AccessResult> {
  const sessionActor = await getSessionActor(req);
  if (sessionActor) {
    if (!sameOriginOk(req)) {
      return { ok: false, response: NextResponse.json({ error: "Cross-origin request rejected" }, { status: 403 }) };
    }
    if (!can(sessionActor.role, permission)) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: `Forbidden — the ${sessionActor.role} role cannot perform this action (${permission})` },
          { status: 403 }
        ),
      };
    }
    return { ok: true, actor: sessionActor };
  }

  const legacy = legacyActor(req, permission);
  if (legacy) return { ok: true, actor: legacy };

  return {
    ok: false,
    response: NextResponse.json({ error: "Unauthorized", requireLogin: requireLogin() }, { status: 401 }),
  };
}
