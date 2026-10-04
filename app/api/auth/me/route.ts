import { NextRequest, NextResponse } from "next/server";
import { demoMode, getSessionActor, requireLogin } from "@/lib/access";
import { permissionsFor } from "@/lib/rbac";

/**
 * Who is signed in, and what may they do? Also tells the browser whether
 * this deployment requires login at all and whether demo mode is on, so the
 * UI can decide between redirecting to /login and staying open for local dev.
 */
export async function GET(req: NextRequest) {
  const flags = { requireLogin: requireLogin(), demoMode: demoMode() };
  const actor = await getSessionActor(req);
  if (!actor) {
    return NextResponse.json({ error: "Not signed in", ...flags }, { status: 401 });
  }
  return NextResponse.json({
    user: {
      id: actor.user!.id,
      email: actor.user!.email,
      name: actor.user!.name,
      role: actor.role,
      clientId: actor.clientId,
    },
    permissions: permissionsFor(actor.role),
    ...flags,
  });
}
