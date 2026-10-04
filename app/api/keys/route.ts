import { NextRequest, NextResponse } from "next/server";
import { generateApiKey, listApiKeys } from "@/lib/apiKeys";
import { authorize } from "@/lib/access";
import { recordAudit } from "@/lib/auditLog";

/** GET: list keys (masked — prefix only, never the full key or anything the hash could be reversed from). */
export async function GET(req: NextRequest) {
  const access = await authorize(req, "keys:manage");
  if (!access.ok) return access.response;
  const keys = (await listApiKeys()).map(({ keyHash: _keyHash, ...safe }) => safe);
  return NextResponse.json({ keys });
}

/** POST: generate a new key. Returns the raw key exactly once — the caller must show it now, it's never retrievable again. */
export async function POST(req: NextRequest) {
  const access = await authorize(req, "keys:manage");
  if (!access.ok) return access.response;
  const actor = access.actor;
  const body = await req.json();
  if (!body.clientId || typeof body.clientId !== "string") {
    return NextResponse.json({ error: "clientId is required" }, { status: 400 });
  }
  const label = typeof body.label === "string" && body.label ? body.label : "Unlabeled key";
  const { rawKey, record } = await generateApiKey(body.clientId, label);
  // Never return keyHash, even though it's one-way — no reason to expose
  // it, and doing so invites treating it as a secret to protect rather
  // than the raw key, which is the thing that actually needs protecting.
  const { keyHash: _keyHash, ...safeRecord } = record;
  await recordAudit({
    clientId: actor.clientId ?? body.clientId,
    actorType: actor.type,
    actorId: actor.label,
    actorRole: actor.role,
    action: "api_key.create",
    targetType: "api_key",
    targetId: record.id,
    details: { forClient: body.clientId, label, keyPrefix: record.keyPrefix },
  });
  return NextResponse.json({ rawKey, record: safeRecord });
}
