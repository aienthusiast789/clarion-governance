import { NextRequest, NextResponse } from "next/server";
import { getHeldResponse, releaseHeldResponse, rejectHeldResponse } from "@/lib/heldResponses";
import { authorize } from "@/lib/access";
import { recordAudit } from "@/lib/auditLog";

/**
 * Release hands over the already-generated response — no re-execution,
 * nothing to resume, the response already exists. Reject permanently
 * withholds it. Same identity and fail-safe requirements as the
 * approvals decide endpoint.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await authorize(req, "approvals:decide");
  if (!access.ok) return access.response;
  const actor = access.actor;

  const { id } = await params;
  const body = await req.json();
  if (!body.decision || !["released", "rejected"].includes(body.decision)) {
    return NextResponse.json({ error: 'decision must be "released" or "rejected"' }, { status: 400 });
  }
  // Identity comes from the session for logged-in users; see the approvals decide route.
  let decidedBy: string;
  if (actor.type === "user") {
    decidedBy = actor.label;
  } else if (typeof body.decidedBy === "string" && body.decidedBy.trim()) {
    decidedBy = body.decidedBy.trim();
  } else {
    return NextResponse.json({ error: "decidedBy (the reviewer's identity) is required" }, { status: 400 });
  }

  const existing = await getHeldResponse(id);
  if (!existing || (actor.clientId && existing.clientId !== actor.clientId)) {
    return NextResponse.json({ error: "Held response not found" }, { status: 404 });
  }
  if (actor.type === "user" && existing.requestedBy && existing.requestedBy === actor.label) {
    return NextResponse.json(
      { error: "You cannot decide a held response for a request you made yourself — ask another approver" },
      { status: 403 }
    );
  }
  if (existing.status !== "pending") {
    return NextResponse.json({ error: `Cannot decide — this held response is already "${existing.status}"`, heldResponse: existing }, { status: 409 });
  }

  const updated =
    body.decision === "released"
      ? await releaseHeldResponse(id, decidedBy, body.note)
      : await rejectHeldResponse(id, decidedBy, body.note);

  if (!updated) {
    return NextResponse.json({ error: "Decision could not be recorded — it may have just expired" }, { status: 409 });
  }
  await recordAudit({
    clientId: existing.clientId,
    actorType: actor.type,
    actorId: actor.label,
    actorRole: actor.role,
    action: body.decision === "released" ? "held_response.release" : "held_response.reject",
    targetType: "held_response",
    targetId: id,
    details: { agentId: existing.agentId, policyId: existing.policyId, requestedBy: existing.requestedBy },
  });
  return NextResponse.json({ heldResponse: updated });
}
