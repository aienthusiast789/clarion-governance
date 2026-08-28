import { describe, it, expect } from "vitest";
import { POST as processPOST } from "@/app/api/process/route";
import { postRequest } from "../helpers";
import { createPolicyVersion } from "@/lib/policies";
import { getGovernanceEvents } from "@/lib/governanceEvents";

describe("Phase 2 end-to-end: the Policy Engine actually gates real Gateway requests", () => {
  it("with zero policies configured, requests proceed exactly as before Phase 2", async () => {
    const res = await processPOST(
      postRequest("/api/process", {
        prompt: "Write a three-sentence product description for a stainless steel water bottle",
        agentId: "e2e-policy-none",
        source: "custom_agent",
      })
    );
    const data = await res.json();
    expect(data.status).toBe("completed");
  });

  it("a real APPROVAL policy actually stops a real request before the model call — spec's own worked example, live", async () => {
    await createPolicyVersion({
      policyId: "e2e-cost-approval",
      name: "High cost requires approval",
      rules: [{ conditions: [{ field: "requestedCost", op: "gt", value: 0.00001 }], decision: "APPROVAL", reason: "Cost exceeds threshold, requires approval" }],
    });

    const res = await processPOST(
      postRequest("/api/process", {
        prompt: "Write a three-sentence product description for a stainless steel water bottle",
        agentId: "e2e-policy-approval",
        source: "custom_agent",
      })
    );
    const data = await res.json();
    expect(data.status).toBe("approval_required");
    expect(data.policy.decision).toBe("APPROVAL");
    expect(data.policy.policyId).toBe("e2e-cost-approval");

    // Confirm this is genuinely auditable, per spec rule 11 — even though
    // no model call happened, a governance event still exists for it.
    const events = await getGovernanceEvents("demo-client");
    const blocked = events.find((e) => e.agentId === "e2e-policy-approval");
    expect(blocked).toBeDefined();
    expect(blocked!.decision).toBe("APPROVAL");
  });

  it("a real BLOCK policy stops a real request outright", async () => {
    await createPolicyVersion({
      policyId: "e2e-block-policy",
      name: "Block everything test",
      rules: [{ conditions: [{ field: "environment", op: "eq", value: "production" }], decision: "BLOCK", reason: "test block" }],
    });

    const res = await processPOST(
      postRequest("/api/process", {
        prompt: "Write a three-sentence product description for a stainless steel water bottle",
        agentId: "e2e-policy-block",
        source: "custom_agent",
      })
    );
    const data = await res.json();
    expect(data.status).toBe("policy_blocked");
    expect(data.policy.decision).toBe("BLOCK");
  });
});
