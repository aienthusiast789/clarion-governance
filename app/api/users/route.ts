import { NextRequest, NextResponse } from "next/server";
import { authorize } from "@/lib/access";
import { createUser, listUsers } from "@/lib/users";
import { recordAudit } from "@/lib/auditLog";
import { isRole } from "@/lib/rbac";

/** GET: users in the caller's organization. Never includes password hashes. */
export async function GET(req: NextRequest) {
  const access = await authorize(req, "users:manage");
  if (!access.ok) return access.response;
  const users = await listUsers(access.actor.clientId ?? undefined);
  return NextResponse.json({ users });
}

/** POST: create a user in the caller's organization. */
export async function POST(req: NextRequest) {
  const access = await authorize(req, "users:manage");
  if (!access.ok) return access.response;
  const actor = access.actor;

  const body = await req.json().catch(() => null);
  if (!body || typeof body.email !== "string" || typeof body.name !== "string" || typeof body.password !== "string") {
    return NextResponse.json({ error: "email, name, password and role are required" }, { status: 400 });
  }
  if (!isRole(body.role)) {
    return NextResponse.json({ error: "role must be admin, approver, auditor or viewer" }, { status: 400 });
  }

  try {
    const user = await createUser({
      email: body.email,
      name: body.name,
      password: body.password,
      role: body.role,
      // A user is always created inside the creating admin's organization.
      // Only the legacy admin key (no organization) may choose one.
      clientId: actor.clientId ?? (typeof body.clientId === "string" ? body.clientId : undefined),
    });
    await recordAudit({
      clientId: user.clientId,
      actorType: actor.type,
      actorId: actor.label,
      actorRole: actor.role,
      action: "user.create",
      targetType: "user",
      targetId: user.id,
      details: { email: user.email, role: user.role },
    });
    return NextResponse.json({ user });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not create user" }, { status: 400 });
  }
}
