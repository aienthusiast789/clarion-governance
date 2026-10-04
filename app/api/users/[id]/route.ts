import { NextRequest, NextResponse } from "next/server";
import { authorize } from "@/lib/access";
import { getUserById, setUserPassword, updateUser } from "@/lib/users";
import { recordAudit } from "@/lib/auditLog";
import { isRole } from "@/lib/rbac";

/**
 * PATCH: change a user's role, active flag, name, or reset their password.
 * Role and active changes revoke the user's sessions immediately. Admins
 * cannot change their own role or active flag (an easy way to lock yourself
 * out), and the last active admin can never be demoted or deactivated.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await authorize(req, "users:manage");
  if (!access.ok) return access.response;
  const actor = access.actor;

  const { id } = await params;
  const target = await getUserById(id);
  if (!target || (actor.clientId && target.clientId !== actor.clientId)) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
  if (body.role !== undefined && !isRole(body.role)) {
    return NextResponse.json({ error: "role must be admin, approver, auditor or viewer" }, { status: 400 });
  }
  if (body.active !== undefined && typeof body.active !== "boolean") {
    return NextResponse.json({ error: "active must be true or false" }, { status: 400 });
  }

  const isSelf = actor.type === "user" && actor.user!.id === target.id;
  if (isSelf && ((body.role !== undefined && body.role !== target.role) || (body.active !== undefined && body.active !== target.active))) {
    return NextResponse.json({ error: "You cannot change your own role or active status" }, { status: 400 });
  }

  try {
    const changes: Record<string, unknown> = {};
    const updated = await updateUser(id, {
      name: typeof body.name === "string" ? body.name : undefined,
      role: body.role,
      active: body.active,
    });
    if (updated.role !== target.role) changes.role = { from: target.role, to: updated.role };
    if (updated.active !== target.active) changes.active = { from: target.active, to: updated.active };
    if (updated.name !== target.name) changes.name = { from: target.name, to: updated.name };

    if (typeof body.password === "string") {
      await setUserPassword(id, body.password);
      changes.passwordReset = true; // the value itself is never logged
    }

    await recordAudit({
      clientId: target.clientId,
      actorType: actor.type,
      actorId: actor.label,
      actorRole: actor.role,
      action: "user.update",
      targetType: "user",
      targetId: id,
      details: { email: target.email, changes },
    });
    return NextResponse.json({ user: updated });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not update user" }, { status: 400 });
  }
}
