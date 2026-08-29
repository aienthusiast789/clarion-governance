import { describe, it, expect } from "vitest";
import { POST as processPOST } from "@/app/api/process/route";
import { POST as toolCallPOST } from "@/app/api/tool-call/route";
import { POST as decidePOST } from "@/app/api/approvals/[approvalId]/decide/route";
import { POST as toolsPOST } from "@/app/api/tools/route";
import { POST as policiesPOST } from "@/app/api/policies/route";
import { postRequest } from "../helpers";
import { getApproval } from "@/lib/approvals";

async function setupApprovalPolicy(policyId: string, threshold = 0.00001) {
  await policiesPOST(
    postRequest("/api/policies", {
      policyId,
      name: "Approval test policy",
      rules: [{ conditions: [{ field: "requestedCost", op: "gt", value: threshold }], decision: "APPROVAL", reason: "cost exceeds threshold" }],
    })
  );
}

describe("Phase 4 end-to-end: model_call approval actually resumes real execution", () => {
  it("a request that requires approval, once approved, is genuinely executed — not just marked approved", async () => {
    await setupApprovalPolicy("model-call-approval-test");

    const res = await processPOST(
      postRequest("/api/process", {
        prompt: "Write a three-sentence product description for a stainless steel water bottle",
        agentId: "resume-test-agent",
        source: "custom_agent",
      })
    );
    const data = await res.json();
    expect(data.status).toBe("approval_required");
    expect(data.approvalId).toBeTruthy();

    // Confirm it's genuinely pending before deciding
    const pending = await getApproval(data.approvalId);
    expect(pending!.status).toBe("pending");

    const decideRes = await decidePOST(
      postRequest(`/api/approvals/${data.approvalId}/decide`, { decision: "approved", decidedBy: "test-admin@company.com" }),
      { params: Promise.resolve({ approvalId: data.approvalId }) }
    );
    const decideData = await decideRes.json();

    // The real proof: execution actually happened — a real completed event exists
    expect(decideData.executionResult.status).toBe("completed");
    expect(decideData.executionResult.event).toBeDefined();
    expect(decideData.executionResult.event.response).toBeTruthy(); // a real model response was generated
    expect(decideData.executionResult.event.costUsd).toBeGreaterThan(0); // real cost was incurred, not $0

    // And the approval record itself now reflects it
    const decided = await getApproval(data.approvalId);
    expect(decided!.status).toBe("approved");
    expect(decided!.decidedBy).toBe("test-admin@company.com");
    expect(decided!.executionResult).toBeTruthy();
  });

  it("rejecting does NOT execute anything", async () => {
    await setupApprovalPolicy("model-call-reject-test");

    const res = await processPOST(
      postRequest("/api/process", {
        prompt: "Write a three-sentence product description for a leather wallet",
        agentId: "reject-test-agent",
        source: "custom_agent",
      })
    );
    const data = await res.json();
    expect(data.status).toBe("approval_required");

    const decideRes = await decidePOST(
      postRequest(`/api/approvals/${data.approvalId}/decide`, { decision: "rejected", decidedBy: "test-admin", note: "not needed right now" }),
      { params: Promise.resolve({ approvalId: data.approvalId }) }
    );
    const decideData = await decideRes.json();
    expect(decideData.approval.status).toBe("rejected");
    expect(decideData.executionResult).toBeUndefined(); // nothing was executed
  });

  it("a decided approval cannot be decided again — fails safe against double-processing", async () => {
    await setupApprovalPolicy("model-call-double-decide-test");
    const res = await processPOST(
      postRequest("/api/process", { prompt: "Explain what DNS does in two sentences", agentId: "double-decide-agent", source: "custom_agent" })
    );
    const data = await res.json();

    await decidePOST(postRequest(`/api/approvals/${data.approvalId}/decide`, { decision: "approved", decidedBy: "admin-1" }), {
      params: Promise.resolve({ approvalId: data.approvalId }),
    });

    const secondAttempt = await decidePOST(
      postRequest(`/api/approvals/${data.approvalId}/decide`, { decision: "approved", decidedBy: "admin-2" }),
      { params: Promise.resolve({ approvalId: data.approvalId }) }
    );
    expect(secondAttempt.status).toBe(409); // conflict — already decided
  });

  it("deciding without an approver identity is rejected — spec rule: approvals must be traceable to a human", async () => {
    await setupApprovalPolicy("model-call-no-identity-test");
    const res = await processPOST(
      postRequest("/api/process", { prompt: "Explain what HTTP status code 404 means in one sentence", agentId: "no-identity-agent", source: "custom_agent" })
    );
    const data = await res.json();

    const decideRes = await decidePOST(postRequest(`/api/approvals/${data.approvalId}/decide`, { decision: "approved" }), {
      params: Promise.resolve({ approvalId: data.approvalId }),
    });
    expect(decideRes.status).toBe(400);
  });

  it("a bare-forged approvedApprovalId (pointing at an unrelated or nonexistent approval) is rejected by /api/process directly", async () => {
    const res = await processPOST(
      postRequest("/api/process", {
        prompt: "test prompt",
        agentId: "forge-test-agent",
        source: "custom_agent",
        approvedApprovalId: "00000000-0000-0000-0000-000000000000",
      })
    );
    expect(res.status).toBe(400);
  });
});

describe("Phase 4 end-to-end: tool_call approval actually resumes real execution", () => {
  it("a tool call requiring approval, once approved, is genuinely re-evaluated and allowed", async () => {
    await toolsPOST(postRequest("/api/tools", { toolId: "resume-test-tool", name: "Resume test tool", allowedActions: ["WRITE"] }));
    await policiesPOST(
      postRequest("/api/policies", {
        policyId: "tool-call-approval-test",
        name: "Tool writes need approval",
        rules: [{ conditions: [{ field: "toolActionClass", op: "eq", value: "WRITE" }], decision: "APPROVAL", reason: "writes need sign-off" }],
      })
    );

    const res = await toolCallPOST(
      postRequest("/api/tool-call", { agentId: "tool-resume-agent", toolId: "resume-test-tool", actionClass: "WRITE", arguments: { record: "update" } })
    );
    const data = await res.json();
    expect(data.decision).toBe("APPROVAL");
    expect(data.approvalId).toBeTruthy();

    const decideRes = await decidePOST(
      postRequest(`/api/approvals/${data.approvalId}/decide`, { decision: "approved", decidedBy: "tool-admin@company.com" }),
      { params: Promise.resolve({ approvalId: data.approvalId }) }
    );
    const decideData = await decideRes.json();
    expect(decideData.executionResult.decision).toBe("ALLOW"); // genuinely re-evaluated and now allowed
    expect(decideData.executionResult.reason).toContain("approval");
  });
});
