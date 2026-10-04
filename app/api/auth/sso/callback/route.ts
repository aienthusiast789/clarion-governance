import { NextRequest, NextResponse } from "next/server";
import { SSO_COOKIE, completeSignIn, getOidcConfig } from "@/lib/oidc";
import { createUser, normalizeEmail } from "@/lib/users";
import { getPool, ensureSchema } from "@/lib/pgClient";
import { rowToUser } from "@/lib/users";
import { createSession, setSessionCookie } from "@/lib/sessions";
import { recordAudit } from "@/lib/auditLog";
import { randomBytes } from "crypto";

function fail(appUrl: string, reason: string, detail?: string) {
  if (detail) console.error("[sso] sign-in rejected:", detail);
  const res = NextResponse.redirect(`${appUrl}/login?error=${reason}`);
  res.cookies.set(SSO_COOKIE, "", { path: "/api/auth/sso", maxAge: 0 });
  return res;
}

/** The identity provider sends the browser back here with a one-time code. */
export async function GET(req: NextRequest) {
  const cfg = getOidcConfig();
  if (!cfg) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const sp = new URL(req.url).searchParams;
  if (sp.get("error")) return fail(cfg.appUrl, "sso_denied", `provider error: ${sp.get("error")}`);

  let identity;
  try {
    identity = await completeSignIn(cfg, { code: sp.get("code"), state: sp.get("state") }, req.cookies.get(SSO_COOKIE)?.value);
  } catch (err) {
    return fail(cfg.appUrl, "sso_failed", err instanceof Error ? err.message : String(err));
  }

  await ensureSchema();
  const email = normalizeEmail(identity.email);
  const existing = await getPool().query("SELECT * FROM users WHERE email = $1", [email]);
  let user;
  let provisioned = false;

  if (existing.rows.length) {
    user = rowToUser(existing.rows[0]);
    if (!user.active) {
      await recordAudit({
        clientId: user.clientId,
        actorType: "anonymous",
        actorId: email,
        action: "auth.sso_denied",
        details: { reason: "account deactivated" },
      });
      return fail(cfg.appUrl, "sso_failed", "account deactivated");
    }
  } else {
    // First SSO sign-in: create the account with the lowest-privilege default
    // role. An admin promotes them from the Users page. The random password
    // is never shown or stored anywhere, so password login stays impossible.
    user = await createUser({
      email,
      name: identity.name,
      password: randomBytes(32).toString("base64url"),
      role: cfg.defaultRole,
      clientId: cfg.orgId,
    });
    provisioned = true;
    await recordAudit({
      clientId: user.clientId,
      actorType: "system",
      actorId: "sso",
      action: "user.sso_provision",
      targetType: "user",
      targetId: user.id,
      details: { email: user.email, role: user.role },
    });
  }

  await getPool().query("UPDATE users SET last_login_at = now(), failed_attempts = 0 WHERE id = $1", [user.id]);
  const { token, expiresAt } = await createSession(user.id, {
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    userAgent: req.headers.get("user-agent"),
  });
  await recordAudit({
    clientId: user.clientId,
    actorType: "user",
    actorId: user.email,
    actorRole: user.role,
    action: "auth.login",
    targetType: "user",
    targetId: user.id,
    details: { method: "sso", provisioned },
  });

  const res = NextResponse.redirect(`${cfg.appUrl}${identity.next}`);
  setSessionCookie(res, token, expiresAt);
  res.cookies.set(SSO_COOKIE, "", { path: "/api/auth/sso", maxAge: 0 });
  return res;
}
