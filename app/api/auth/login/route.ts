import { NextRequest, NextResponse } from "next/server";
import { authenticateUser, countUsers, createUser, normalizeEmail } from "@/lib/users";
import { createSession, setSessionCookie } from "@/lib/sessions";
import { recordAudit } from "@/lib/auditLog";
import { rateLimit } from "@/lib/rateLimit";

/**
 * First-run bootstrap: when no users exist yet and BOOTSTRAP_ADMIN_EMAIL /
 * BOOTSTRAP_ADMIN_PASSWORD are set, the first login attempt creates that
 * admin account. This is how a fresh deployment gets its first user without
 * a shared key or a hand-run SQL statement. Once any user exists it does
 * nothing, so the env vars can (and should) be removed afterwards.
 */
async function ensureBootstrapAdmin(): Promise<void> {
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL;
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  if (!email || !password) return;
  if ((await countUsers()) > 0) return;
  try {
    const user = await createUser({
      email,
      name: process.env.BOOTSTRAP_ADMIN_NAME || "Administrator",
      password,
      role: "admin",
      clientId: process.env.BOOTSTRAP_ORG_ID || "default-org",
    });
    await recordAudit({
      clientId: user.clientId,
      actorType: "system",
      actorId: "bootstrap",
      action: "user.bootstrap_admin",
      targetType: "user",
      targetId: user.id,
      details: { email: user.email },
    });
  } catch {
    // Misconfigured bootstrap values (e.g. a too-short password) must not
    // block login attempts; the failure shows up as "no such user".
  }
}

const LOGIN_MAX_PER_WINDOW = 20;
const LOGIN_WINDOW_MS = 15 * 60_000;

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const limit = rateLimit(`login:${ip}`, LOGIN_MAX_PER_WINDOW, LOGIN_WINDOW_MS);
  if (!limit.ok) {
    return NextResponse.json(
      { error: "Too many sign-in attempts. Please wait a few minutes and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
    );
  }

  const body = await req.json().catch(() => null);
  if (!body || typeof body.email !== "string" || typeof body.password !== "string") {
    return NextResponse.json({ error: "email and password are required" }, { status: 400 });
  }

  await ensureBootstrapAdmin();
  const result = await authenticateUser(body.email, body.password);

  if (!result.ok) {
    // Only the moment an account locks is recorded. Logging every failed
    // attempt would let anyone with an HTTP client fill the audit log.
    if (result.justLocked) {
      await recordAudit({
        actorType: "anonymous",
        actorId: normalizeEmail(body.email).slice(0, 200),
        action: "auth.account_locked",
        details: { reason: "too many failed attempts" },
      });
    }
    return NextResponse.json({ error: result.error }, { status: result.code === "locked" ? 429 : 401 });
  }

  const { token, expiresAt } = await createSession(result.user.id, {
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    userAgent: req.headers.get("user-agent"),
  });
  await recordAudit({
    clientId: result.user.clientId,
    actorType: "user",
    actorId: result.user.email,
    actorRole: result.user.role,
    action: "auth.login",
    targetType: "user",
    targetId: result.user.id,
  });

  const res = NextResponse.json({
    user: { id: result.user.id, email: result.user.email, name: result.user.name, role: result.user.role },
  });
  setSessionCookie(res, token, expiresAt);
  return res;
}
