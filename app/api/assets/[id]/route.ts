import { NextRequest, NextResponse } from "next/server";
import { authorize } from "@/lib/access";
import { recordAudit } from "@/lib/auditLog";
import { ASSET_STATUSES, RISK_TIERS, SENSITIVITIES, getAsset, updateAsset, type AssetInput } from "@/lib/assets";

const ALLOWED = ["name", "kind", "vendor", "ownerName", "department", "project", "dataSensitivity", "riskTier", "riskRationale", "status", "lastReview"] as const;

/** Edit an asset. A status change to or from "suspended" is the kill switch and is audited as such. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await authorize(req, "assets:write");
  if (!access.ok) return access.response;
  const actor = access.actor;
  if (!actor.clientId) return NextResponse.json({ error: "Sign in as an organization user." }, { status: 400 });

  const { id } = await params;
  const before = await getAsset(actor.clientId, id);
  if (!before) return NextResponse.json({ error: "Asset not found" }, { status: 404 });

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  if (body.riskTier !== undefined && !(RISK_TIERS as readonly string[]).includes(body.riskTier)) return NextResponse.json({ error: "invalid riskTier" }, { status: 400 });
  if (body.status !== undefined && !(ASSET_STATUSES as readonly string[]).includes(body.status)) return NextResponse.json({ error: "invalid status" }, { status: 400 });
  if (body.dataSensitivity !== undefined && !(SENSITIVITIES as readonly string[]).includes(body.dataSensitivity)) return NextResponse.json({ error: "invalid dataSensitivity" }, { status: 400 });

  const patch: Record<string, unknown> = {};
  for (const k of ALLOWED) if (k in body) patch[k] = body[k];
  const after = await updateAsset(actor.clientId, id, patch as Partial<AssetInput>);

  const suspendChange = before.status !== after?.status && (before.status === "suspended" || after?.status === "suspended");
  await recordAudit({
    clientId: actor.clientId, actorType: actor.type, actorId: actor.label, actorRole: actor.role,
    action: suspendChange ? (after?.status === "suspended" ? "asset.suspend" : "asset.reinstate") : "asset.update",
    targetType: "asset", targetId: id,
    details: { name: before.name, from: { status: before.status, riskTier: before.riskTier }, to: { status: after?.status, riskTier: after?.riskTier } },
  });
  return NextResponse.json({ asset: after });
}
