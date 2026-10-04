import { NextRequest, NextResponse } from "next/server";
import { demoMode } from "@/lib/access";
import { isDemoAccountEmail } from "@/lib/demo";
import { getPool, ensureSchema } from "@/lib/pgClient";
import { rowToUser } from "@/lib/users";
import { createSession, setSessionCookie } from "@/lib/sessions";
import { recordAudit } from "@/lib/auditLog";

/** One-click sign-in as a demo persona. Only exists while DEMO_MODE=true, and only for the fixed demo accounts. */
export async function POST(req: NextRequest) {
  if (!demoMode()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await req.json().catch(() => null);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!isDemoAccountEmail(email)) return NextResponse.json({ error: "Not a demo account" }, { status: 400 });

  await ensureSchema();
  const row = await getPool().query("SELECT * FROM users WHERE email = $1 AND active = true", [email]);
  if (!row.rows.length) return NextResponse.json({ error: "Demo data not seeded yet" }, { status: 409 });
  const user = rowToUser(row.rows[0]);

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
    details: { method: "demo" },
  });
  const res = NextResponse.json({ user: { id: user.id, email: user.email, name: user.name, role: user.role } });
  setSessionCookie(res, token, expiresAt);
  return res;
}
