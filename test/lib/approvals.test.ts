import { describe, it, expect } from "vitest";
import { createApprovalRequest, getApproval, listPendingApprovals, approveAndConsume, rejectApproval, hashRequestBody } from "@/lib/approvals";

describe("Approvals — creation and lookup", () => {
  it("creates a pending approval with the original request stored verbatim", async () => {
    const record = await createApprovalRequest({
      traceId: "t1",
      clientId: "client-a",
      agentId: "agent-1",
      actionType: "model_call",
      originalRequest: { prompt: "do the expensive thing", agentId: "agent-1" },
      reason: "cost exceeds threshold",
    });
    expect(record.status).toBe("pending");
    expect(record.originalRequest).toEqual({ prompt: "do the expensive thing", agentId: "agent-1" });
  });

  it("appears in listPendingApprovals", async () => {
    await createApprovalRequest({
      traceId: "t2",
      clientId: "client-list-test",
      agentId: "agent-1",
      actionType: "model_call",
      originalRequest: { prompt: "x" },
      reason: "test",
    });
    const list = await listPendingApprovals("client-list-test");
    expect(list.length).toBe(1);
  });
});

describe("Approvals — expiration fails safe", () => {
  it("a request that expires immediately is correctly reported as expired on read", async () => {
    const record = await createApprovalRequest({
      traceId: "t3",
      clientId: "client-b",
      agentId: "agent-1",
      actionType: "model_call",
      originalRequest: { prompt: "x" },
      reason: "test",
      expiresInSeconds: -1, // already expired the instant it's created
    });
    const fetched = await getApproval(record.approvalId);
    expect(fetched!.status).toBe("expired");
  });

  it("an expired approval cannot be approved — fails safe, does not silently proceed", async () => {
    const record = await createApprovalRequest({
      traceId: "t4",
      clientId: "client-c",
      agentId: "agent-1",
      actionType: "model_call",
      originalRequest: { prompt: "x" },
      reason: "test",
      expiresInSeconds: -1,
    });
    const result = await approveAndConsume(record.approvalId, "test-admin");
    expect(result).toBeNull(); // refused, not silently granted
  });

  it("an expired approval cannot be rejected either — it's already resolved by expiry", async () => {
    const record = await createApprovalRequest({
      traceId: "t5",
      clientId: "client-d",
      agentId: "agent-1",
      actionType: "model_call",
      originalRequest: { prompt: "x" },
      reason: "test",
      expiresInSeconds: -1,
    });
    const result = await rejectApproval(record.approvalId, "test-admin");
    expect(result).toBeNull();
  });
});

describe("Approvals — approve/reject are single-use", () => {
  it("approving twice — the second call is refused", async () => {
    const record = await createApprovalRequest({
      traceId: "t6",
      clientId: "client-e",
      agentId: "agent-1",
      actionType: "model_call",
      originalRequest: { prompt: "x" },
      reason: "test",
    });
    const first = await approveAndConsume(record.approvalId, "admin-1");
    expect(first).not.toBeNull();
    expect(first!.status).toBe("approved");

    const second = await approveAndConsume(record.approvalId, "admin-2");
    expect(second).toBeNull(); // already consumed — replay refused
  });

  it("decidedBy is recorded — approvals are traceable to a specific human identity", async () => {
    const record = await createApprovalRequest({
      traceId: "t7",
      clientId: "client-f",
      agentId: "agent-1",
      actionType: "model_call",
      originalRequest: { prompt: "x" },
      reason: "test",
    });
    const result = await approveAndConsume(record.approvalId, "jane.smith@company.com", "looks fine, approving");
    expect(result!.decidedBy).toBe("jane.smith@company.com");
    expect(result!.decisionNote).toBe("looks fine, approving");
    expect(result!.decidedAt).not.toBeNull();
  });

  it("rejecting logs a clear reason", async () => {
    const record = await createApprovalRequest({
      traceId: "t8",
      clientId: "client-g",
      agentId: "agent-1",
      actionType: "model_call",
      originalRequest: { prompt: "x" },
      reason: "test",
    });
    const result = await rejectApproval(record.approvalId, "admin-3", "too risky, denying");
    expect(result!.status).toBe("rejected");
    expect(result!.decisionNote).toBe("too risky, denying");
  });
});

describe("Approvals — request hashing", () => {
  it("identical request bodies produce identical hashes", () => {
    const a = hashRequestBody({ prompt: "hello", agentId: "x" });
    const b = hashRequestBody({ prompt: "hello", agentId: "x" });
    expect(a).toBe(b);
  });

  it("different request bodies produce different hashes", () => {
    const a = hashRequestBody({ prompt: "hello", agentId: "x" });
    const b = hashRequestBody({ prompt: "goodbye", agentId: "x" });
    expect(a).not.toBe(b);
  });

  it("the approvedApprovalId field itself is excluded from the hash — otherwise a resubmitted request could never match its own stored hash", () => {
    const withoutField = hashRequestBody({ prompt: "hello" });
    const withField = hashRequestBody({ prompt: "hello", approvedApprovalId: "some-id" });
    expect(withoutField).toBe(withField);
  });
});
