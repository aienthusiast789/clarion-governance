import { NextRequest, NextResponse } from "next/server";
import { clearSessionCookie, destroySession, readSessionToken, validateSession } from "@/lib/sessions";
import { recordAudit } from "@/lib/auditLog";

export async function POST(req: NextRequest) {
  const token = readSessionToken(req);
  if (token) {
    const user = await validateSession(token);
    await destroySession(token);
    if (user) {
      await recordAudit({
        clientId: user.clientId,
        actorType: "user",
        actorId: user.email,
        actorRole: user.role,
        action: "auth.logout",
        targetType: "user",
        targetId: user.id,
      });
    }
  }
  const res = NextResponse.json({ status: "logged_out" });
  clearSessionCookie(res);
  return res;
}
