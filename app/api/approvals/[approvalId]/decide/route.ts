import { NextRequest, NextResponse } from "next/server";
import { getApproval, approveAndConsume, rejectApproval, storeExecutionResult } from "@/lib/approvals";
import { isAdminAuthorized } from "@/lib/adminAuth";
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
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { approvalId } = await params;
  const body = await req.json();
  if (!body.decision || !["approved", "rejected"].includes(body.decision)) {
    return NextResponse.json({ error: 'decision must be "approved" or "rejected"' }, { status: 400 });
  }
  if (!body.decidedBy || typeof body.decidedBy !== "string") {
    // Spec rule: "approvals must be traceable to a specific human identity" — not optional.
    return NextResponse.json({ error: "decidedBy (the approver's identity) is required" }, { status: 400 });
  }

  const existing = await getApproval(approvalId);
  if (!existing) {
    return NextResponse.json({ error: "Approval not found" }, { status: 404 });
  }
  if (existing.status !== "pending") {
    // Fails safe, per spec: an expired or already-decided request never silently proceeds.
    return NextResponse.json({ error: `Cannot decide — this approval is already "${existing.status}"`, approval: existing }, { status: 409 });
  }

  if (body.decision === "rejected") {
    const rejected = await rejectApproval(approvalId, body.decidedBy, body.note);
    return NextResponse.json({ approval: rejected });
  }

  // --- Approve, then actually resume execution ---
  const approved = await approveAndConsume(approvalId, body.decidedBy, body.note);
  if (!approved) {
    return NextResponse.json({ error: "Approval could not be granted — it may have just expired" }, { status: 409 });
  }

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
