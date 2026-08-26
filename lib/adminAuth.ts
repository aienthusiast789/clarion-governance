import { NextRequest } from "next/server";

/**
 * Gates access to key management itself (create/list/revoke) — a
 * different trust boundary than lib/auth.ts, which gates the governance
 * pipeline. Set ADMIN_KEY in .env.local for anything beyond local dev.
 *
 * Deliberately simple, and deliberately insecure by default: if ADMIN_KEY
 * isn't set, this falls open so the settings page works out of the box
 * for local development — the same "fall open with zero config" pattern
 * used everywhere else in this MVP. This is not acceptable for a real
 * deployment; set ADMIN_KEY before putting this anywhere reachable by
 * anyone other than you.
 */
export function isAdminAuthorized(req: NextRequest): boolean {
  const adminKey = process.env.ADMIN_KEY;
  if (!adminKey) return true; // fall open — local dev only, see note above
  return req.headers.get("x-admin-key") === adminKey;
}
