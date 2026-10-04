import { NextRequest, NextResponse } from "next/server";
import { revokeApiKey } from "@/lib/apiKeys";
import { authorize } from "@/lib/access";
import { recordAudit } from "@/lib/auditLog";

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await authorize(req, "keys:manage");
  if (!access.ok) return access.response;
  const actor = access.actor;
  const { id } = await params;
  const revoked = await revokeApiKey(id);
  if (!revoked) {
    return NextResponse.json({ error: "Key not found or already revoked" }, { status: 404 });
  }
  await recordAudit({
    clientId: actor.clientId,
    actorType: actor.type,
    actorId: actor.label,
    actorRole: actor.role,
    action: "api_key.revoke",
    targetType: "api_key",
    targetId: id,
  });
  return NextResponse.json({ status: "revoked" });
}
