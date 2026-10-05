import { NextRequest, NextResponse } from "next/server";
import { authorize } from "@/lib/access";
import { recordAudit } from "@/lib/auditLog";
import { ASSET_STATUSES, RISK_TIERS, SENSITIVITIES, createAsset, listAssets } from "@/lib/assets";
import { isAiToolId, AI_TOOLS } from "@/lib/connectors/catalog";

export async function GET(req: NextRequest) {
  const access = await authorize(req, "assets:read");
  if (!access.ok) return access.response;
  if (!access.actor.clientId) return NextResponse.json({ error: "Sign in as an organization user to use the registry." }, { status: 400 });
  return NextResponse.json({ assets: await listAssets(access.actor.clientId) });
}

function bad(msg: string) {
  return NextResponse.json({ error: msg }, { status: 400 });
}

export async function POST(req: NextRequest) {
  const access = await authorize(req, "assets:write");
  if (!access.ok) return access.response;
  const actor = access.actor;
  if (!actor.clientId) return bad("Sign in as an organization user to use the registry.");

  const body = await req.json().catch(() => null);
  if (!body || typeof body.name !== "string" || !body.name.trim()) return bad("name is required");
  if (!isAiToolId(body.aiTool)) return bad(`aiTool must be one of ${Object.keys(AI_TOOLS).join(", ")}`);
  if (body.riskTier && !(RISK_TIERS as readonly string[]).includes(body.riskTier)) return bad("invalid riskTier");
  if (body.status && !(ASSET_STATUSES as readonly string[]).includes(body.status)) return bad("invalid status");
  if (body.dataSensitivity && !(SENSITIVITIES as readonly string[]).includes(body.dataSensitivity)) return bad("invalid dataSensitivity");

  const asset = await createAsset(actor.clientId, {
    name: body.name.trim().slice(0, 120),
    aiTool: body.aiTool,
    kind: body.kind,
    vendor: body.vendor ?? AI_TOOLS[body.aiTool as keyof typeof AI_TOOLS].vendor,
    ownerName: body.ownerName,
    department: body.department,
    project: body.project || null,
    dataSensitivity: body.dataSensitivity,
    riskTier: body.riskTier,
    riskRationale: body.riskRationale,
    status: body.status,
    // Whether Clarion can block a tool is a fact about the integration, not something a form can claim.
    enforcement: AI_TOOLS[body.aiTool as keyof typeof AI_TOOLS].mode,
    lastReview: body.lastReview || null,
  });
  await recordAudit({
    clientId: actor.clientId, actorType: actor.type, actorId: actor.label, actorRole: actor.role,
    action: "asset.register", targetType: "asset", targetId: asset.id,
    details: { name: asset.name, aiTool: asset.aiTool, riskTier: asset.riskTier },
  });
  return NextResponse.json({ asset }, { status: 201 });
}
