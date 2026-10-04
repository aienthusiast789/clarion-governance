import crypto from "crypto";
import { NextRequest } from "next/server";

/**
 * Gates access to admin-scope routes (key management, policies, tools,
 * approvals, purge, and the all-clients events view) — a different trust
 * boundary than lib/auth.ts, which gates the governance pipeline itself.
 *
 * Behavior:
 *  - ADMIN_KEY set: the request must send a matching x-admin-key header.
 *    The comparison is constant-time so the key can't be recovered by
 *    measuring response times.
 *  - ADMIN_KEY unset, NODE_ENV !== "production": falls open, so a fresh
 *    local checkout (`npm run dev`) works with zero setup.
 *  - ADMIN_KEY unset, NODE_ENV === "production": FAILS CLOSED. A real
 *    deployment that forgot to set the key must refuse admin requests, not
 *    silently expose them. (Previously this fell open everywhere.)
 *
 * This is still a single shared secret with no per-user identity. Real
 * user accounts and roles replace it in the next phase.
 */

function safeEqual(a: string, b: string): boolean {
  // Hash both sides first so timingSafeEqual always compares equal-length
  // buffers — otherwise differing lengths would throw or leak length.
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function isAdminAuthorized(req: NextRequest): boolean {
  const adminKey = process.env.ADMIN_KEY;
  if (!adminKey) {
    return process.env.NODE_ENV !== "production";
  }
  const provided = req.headers.get("x-admin-key");
  if (!provided) return false;
  return safeEqual(provided, adminKey);
}
