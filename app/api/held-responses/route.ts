import { NextRequest, NextResponse } from "next/server";
import { listPendingHeldResponses } from "@/lib/heldResponses";
import { authorize } from "@/lib/access";

export async function GET(req: NextRequest) {
  const access = await authorize(req, "approvals:read");
  if (!access.ok) return access.response;
  const heldResponses = await listPendingHeldResponses(access.actor.clientId ?? undefined);
  return NextResponse.json({ heldResponses });
}
