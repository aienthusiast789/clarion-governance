import { NextRequest, NextResponse } from "next/server";
import { getApproval, approveAndConsume, rejectApproval, storeExecutionResult } from "@/lib/approvals";
import { authorize } from "@/lib/access";
import { recordAudit } from "@/lib/auditLog";
import { POST as processPOST } from "@/app/api/process/route";
import { evaluateToolCall } from "@/lib/toolGovernor";
import { PipelineRequest, ToolCallRequest } from "@/lib/types";

/**
 * The one place "resume" actually happens. Deciding to reject just
 * updates state — no execution. Deciding to approve does two things in
 * order: (1) mark the record approved+consumed FIRST, so the audit trail
 * shows the human decision even if execution then fails for some
 * unrelated reason, then (2) actually re-execute the exact original
 * stored request for real.
 *
 * For model_call, resuming means calling the real Gateway POST handler
 * directly (no HTTP round trip — Next.js route handlers are just plain
 * async functions, importable and callable like any other), with the
 * stored original request plus approvedApprovalId set — the one field
 * that lets it skip re-evaluating policy, since a human already decided.
 *
 * For tool_call, resuming calls evaluateToolCall directly with
 * skipPolicyEngine: true — a genuine TypeScript parameter, not a
 * body field, since evaluateToolCall isn't bound to an HTTP handler's
 * fixed signature the way the Gateway is.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ approvalId: string }> }) {
  const access = await authorize(req, "approvals:decide");
  if (!access.ok) return access.response;
  const actor = access.actor;

  const { approvalId } = await params;
  const body = await req.json();
  if (!body.decision || !["approved", "rejected"].includes(body.decision)) {
    return NextResponse.json({ error: 'decision must be "approved" or "rejected"' }, { status: 400 });
  }

  // Spec rule: "approvals must be traceable to a specific human identity".
  // For a logged-in user the identity comes from the session and anything
  // sent in the request body is ignored — a client can never claim to be
  // someone else. Only the legacy shared admin key (which has no identity of
  // its own) still has to name the approver in the body.
  let decidedBy: string;
  if (actor.type === "user") {
    decidedBy = actor.label;
  } else if (typeof body.decidedBy === "string" && body.decidedBy.trim()) {
    decidedBy = body.decidedBy.trim();
  } else {
    return NextResponse.json({ error: "decidedBy (the approver's identity) is required" }, { status: 400 });
  }

  const existing = await getApproval(approvalId);
  // Another organization's approval looks the same as one that doesn't exist.
  if (!existing || (actor.clientId && existing.clientId !== actor.clientId)) {
    return NextResponse.json({ error: "Approval not found" }, { status: 404 });
  }
  // Separation of duties: nobody approves or rejects an action they triggered.
  if (actor.type === "user" && existing.requestedBy && existing.requestedBy === actor.label) {
    return NextResponse.json(
      { error: "You cannot decide an approval for a request you made yourself — ask another approver" },
      { status: 403 }
    );
  }
  if (existing.status !== "pending") {
    // Fails safe, per spec: an expired or already-decided request never silently proceeds.
    return NextResponse.json({ error: `Cannot decide — this approval is already "${existing.status}"`, approval: existing }, { status: 409 });
  }

  if (body.decision === "rejected") {
    const rejected = await rejectApproval(approvalId, decidedBy, body.note);
    await recordAudit({
      clientId: existing.clientId,
      actorType: actor.type,
      actorId: actor.label,
      actorRole: actor.role,
      action: "approval.reject",
      targetType: "approval",
      targetId: approvalId,
      details: { actionType: existing.actionType, agentId: existing.agentId, policyId: existing.policyId, requestedBy: existing.requestedBy },
    });
    return NextResponse.json({ approval: rejected });
  }

  // --- Approve, then actually resume execution ---
  const approved = await approveAndConsume(approvalId, decidedBy, body.note);
  if (!approved) {
    return NextResponse.json({ error: "Approval could not be granted — it may have just expired" }, { status: 409 });
  }
  await recordAudit({
    clientId: approved.clientId,
    actorType: actor.type,
    actorId: actor.label,
    actorRole: actor.role,
    action: "approval.approve",
    targetType: "approval",
    targetId: approvalId,
    details: { actionType: approved.actionType, agentId: approved.agentId, policyId: approved.policyId, requestedBy: approved.requestedBy },
  });

  let executionResult: Record<string, unknown>;

  if (approved.actionType === "model_call") {
    const resumeBody: PipelineRequest = {
      ...(approved.originalRequest as unknown as PipelineRequest),
      approvedApprovalId: approvalId,
      approvalOriginTraceId: approved.traceId, // links this execution back to the original blocked attempt for trace correlation
    };
    const resumeReq = new NextRequest(new URL("/api/process", "http://localhost:3000"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(resumeBody),
    });
    const resumeRes = await processPOST(resumeReq);
    executionResult = await resumeRes.json();
  } else {
    const toolResumeBody: ToolCallRequest = {
      ...(approved.originalRequest as unknown as ToolCallRequest),
      parentTraceId: approved.traceId, // links this execution back to the original blocked attempt — no collision risk here, unlike the Gateway's parentRequestId
    };
    const result = await evaluateToolCall(toolResumeBody, approved.clientId, { skipPolicyEngine: true });
    executionResult = result as unknown as Record<string, unknown>;
  }

  await storeExecutionResult(approvalId, executionResult);
  return NextResponse.json({ approval: { ...approved, executionResult }, executionResult });
}
