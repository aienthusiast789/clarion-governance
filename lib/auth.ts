import { NextRequest } from "next/server";
import { findClientByRawKey, hasAnyKeyRecordsEver } from "./apiKeys";
import { getSessionActor, requireLogin } from "./access";
import { can } from "./rbac";

/**
 * Authentication for the governance pipeline (the endpoints agents and the
 * Live console call). Three ways in, checked in this order:
 *
 *  1. x-api-key header — a generated, hashed, revocable client key
 *     (lib/apiKeys.ts), or a legacy API_KEYS env entry. Machine callers.
 *  2. A logged-in user's session cookie — the Live console in the browser.
 *     The request runs as that user's organization, and the user's identity
 *     travels with it so an approval can record who asked.
 *  3. Zero-config demo fallback: if no keys have EVER been created and
 *     REQUIRE_LOGIN is not set, requests run as "demo-client". With
 *     REQUIRE_LOGIN=true this fallback is disabled.
 *
 * /settings/keys is intentionally not linked from the main navigation
 * (it's an internal admin tool) but the route and its API endpoints are
 * live, protected by an admin session or ADMIN_KEY (see lib/access.ts).
 *
 * Without keys, "agentId" is just free text a client could set to anything,
 * including someone else's name. With them, every event is scoped to the
 * client who authenticated, not to whatever string was typed into a form.
 */

export interface AuthResult {
  ok: boolean;
  clientId?: string;
  error?: string;
  /** Set when the caller is a logged-in user (not an API key): their email. */
  userLabel?: string;
  userRole?: string;
}

function loadStaticKeyMap(): Map<string, string> {
  const raw = process.env.API_KEYS || "";
  const map = new Map<string, string>();
  for (const pair of raw.split(",")) {
    const [key, clientId] = pair.split(":").map((s) => s.trim());
    if (key && clientId) map.set(key, clientId);
  }
  return map;
}

export async function authenticate(req: NextRequest): Promise<AuthResult> {
  const provided = req.headers.get("x-api-key");

  // Browser callers: a valid login session stands in for an API key.
  if (!provided) {
    const session = await getSessionActor(req);
    if (session) {
      if (!can(session.role, "console:use")) {
        return { ok: false, error: `The ${session.role} role is read-only and cannot submit requests` };
      }
      return {
        ok: true,
        clientId: session.clientId ?? "default-org",
        userLabel: session.label,
        userRole: session.role,
      };
    }
  }

  const staticKeyMap = loadStaticKeyMap();
  const hasStaticKeys = staticKeyMap.size > 0;
  const anyDynamicKeyEverExisted = await hasAnyKeyRecordsEver();

  // No keys configured anywhere, ever — fall open to a demo client so the
  // playground and local dev keep working without any setup. Critically,
  // this checks whether a key was EVER created, not whether one is
  // currently active — revoking your only key must reject requests, not
  // silently reopen the system. See hasAnyKeyRecordsEver()'s doc comment.
  // Disabled entirely when REQUIRE_LOGIN=true.
  if (!hasStaticKeys && !anyDynamicKeyEverExisted && !requireLogin()) {
    return { ok: true, clientId: "demo-client" };
  }

  if (!provided) {
    return { ok: false, error: requireLogin() ? "Login required" : "Missing x-api-key header" };
  }

  // Check generated/hashed keys first (the real mechanism going forward).
  const dynamicClientId = await findClientByRawKey(provided);
  if (dynamicClientId) {
    return { ok: true, clientId: dynamicClientId };
  }

  // Fall back to the static env-configured map.
  const staticClientId = staticKeyMap.get(provided);
  if (staticClientId) {
    return { ok: true, clientId: staticClientId };
  }

  return { ok: false, error: "Invalid API key" };
}
