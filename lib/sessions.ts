import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getPool, ensureSchema } from "./pgClient";
import { UserRecord, rowToUser } from "./users";

/**
 * Server-side sessions. The browser holds an opaque random token in an
 * httpOnly cookie; the database holds only its SHA-256 hash. That means a
 * leaked database yields no usable sessions, scripts on the page can't read
 * the cookie, and a session can be revoked instantly (logout, role change,
 * deactivation) — none of which a signed-JWT cookie gives you for free.
 */

export const SESSION_COOKIE = "clarion_session";
const SESSION_TTL_HOURS = 8;

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function createSession(
  userId: string,
  meta: { ip?: string | null; userAgent?: string | null } = {}
): Promise<{ token: string; expiresAt: Date }> {
  await ensureSchema();
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 60 * 60 * 1000);

  await getPool().query(
    `INSERT INTO sessions (token_hash, user_id, expires_at, ip, user_agent) VALUES ($1, $2, $3, $4, $5)`,
    [hashToken(token), userId, expiresAt.toISOString(), meta.ip ?? null, meta.userAgent?.slice(0, 300) ?? null]
  );
  // Opportunistic cleanup keeps the table small without a scheduled job.
  getPool().query("DELETE FROM sessions WHERE expires_at < now()").catch(() => {});
  return { token, expiresAt };
}

/** Returns the active user for a session token, or null if invalid, expired or the user is deactivated. */
export async function validateSession(token: string): Promise<UserRecord | null> {
  if (!token) return null;
  await ensureSchema();
  const hash = hashToken(token);
  const result = await getPool().query(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active = true`,
    [hash]
  );
  if (!result.rows.length) return null;
  getPool()
    .query("UPDATE sessions SET last_seen_at = now() WHERE token_hash = $1", [hash])
    .catch(() => {});
  return rowToUser(result.rows[0]);
}

export async function destroySession(token: string): Promise<void> {
  if (!token) return;
  await ensureSchema();
  await getPool().query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(token)]);
}

export function readSessionToken(req: NextRequest): string | null {
  return req.cookies.get(SESSION_COOKIE)?.value ?? null;
}

export function setSessionCookie(res: NextResponse, token: string, expiresAt: Date): void {
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}
