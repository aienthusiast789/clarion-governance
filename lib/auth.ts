import { NextRequest } from "next/server";
import { findClientByRawKey, hasAnyKeyRecordsEver } from "./apiKeys";

/**
 * API key auth, backed by real generated/hashed/revocable keys
 * (lib/apiKeys.ts) as the primary mechanism. The old flat API_KEYS env var
 * still works too — useful for seeding a key via config/CI without going
 * through the UI — but a real client today gets a generated key from
 * /settings/keys, not a hand-typed one in an env file.
 *
 * /settings/keys is intentionally not linked from the main navigation
 * (it's an internal admin tool, not something a visitor or prospect needs
 * to see) but the route and its API endpoints are fully live — reachable
 * directly, protected by ADMIN_KEY (see lib/adminAuth.ts).
 *
 * This is what makes Pattern B (and multi-client usage generally) real:
 * without it, "agentId" is just free text a client could set to anything,
 * including someone else's name. With it, every event is scoped to the
 * client who authenticated, not to whatever string was typed into a form.
 */

export interface AuthResult {
  ok: boolean;
  clientId?: string;
  error?: string;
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
  const staticKeyMap = loadStaticKeyMap();
  const hasStaticKeys = staticKeyMap.size > 0;
  const anyDynamicKeyEverExisted = await hasAnyKeyRecordsEver();

  // No keys configured anywhere, ever — fall open to a demo client so the
  // playground and local dev keep working without any setup. Critically,
  // this checks whether a key was EVER created, not whether one is
  // currently active — revoking your only key must reject requests, not
  // silently reopen the system. See hasAnyKeyRecordsEver()'s doc comment.
  if (!hasStaticKeys && !anyDynamicKeyEverExisted) {
    return { ok: true, clientId: "demo-client" };
  }

  const provided = req.headers.get("x-api-key");
  if (!provided) {
    return { ok: false, error: "Missing x-api-key header" };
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
