import { NextRequest, NextResponse } from "next/server";
import { getHeldResponse, releaseHeldResponse, rejectHeldResponse } from "@/lib/heldResponses";
import { isAdminAuthorized } from "@/lib/adminAuth";

/**
 * Release hands over the already-generated response — no re-execution,
 * nothing to resume, the response already exists. Reject permanently
 * withholds it. Same identity and fail-safe requirements as the
 * approvals decide endpoint.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const body = await req.json();
  if (!body.decision || !["released", "rejected"].includes(body.decision)) {
    return NextResponse.json({ error: 'decision must be "released" or "rejected"' }, { status: 400 });
  }
  if (!body.decidedBy || typeof body.decidedBy !== "string") {
    return NextResponse.json({ error: "decidedBy (the reviewer's identity) is required" }, { status: 400 });
  }

  const existing = await getHeldResponse(id);
  if (!existing) {
    return NextResponse.json({ error: "Held response not found" }, { status: 404 });
  }
  if (existing.status !== "pending") {
    return NextResponse.json({ error: `Cannot decide — this held response is already "${existing.status}"`, heldResponse: existing }, { status: 409 });
  }

  const updated =
    body.decision === "released"
      ? await releaseHeldResponse(id, body.decidedBy, body.note)
      : await rejectHeldResponse(id, body.decidedBy, body.note);

  if (!updated) {
    return NextResponse.json({ error: "Decision could not be recorded — it may have just expired" }, { status: 409 });
  }
  return NextResponse.json({ heldResponse: updated });
}
