import { describe, it, expect } from "vitest";
import { evaluatePolicyEngine, dryRunPolicyEngine } from "@/lib/policyEngine";
import { createPolicyVersion } from "@/lib/policies";
import { GovernanceAction } from "@/lib/types";
import { getGovernanceEvents } from "@/lib/governanceEvents";

function testAction(overrides: Partial<GovernanceAction> = {}): GovernanceAction {
  return {
    traceId: "trace-1",
    timestamp: new Date().toISOString(),
    actor: "client-a",
    agentId: "agent-1",
    environment: "production",
    actionType: "model_call",
    ...overrides,
  };
}

describe("Policy engine — no policies configured (zero-config default)", () => {
  it("ALLOWs everything when nothing is configured", async () => {
    const result = await evaluatePolicyEngine(testAction());
    expect(result.decision).toBe("ALLOW");
    expect(result.policyId).toBeNull();
  });
});

describe("Policy engine — single-rule cases", () => {
  it("a matching ALLOW rule produces ALLOW", async () => {
    await createPolicyVersion({
      policyId: "allow-test",
      name: "Allow test",
      rules: [{ conditions: [{ field: "environment", op: "eq", value: "production" }], decision: "ALLOW", reason: "prod ok" }],
    });
    const result = await evaluatePolicyEngine(testAction());
    expect(result.decision).toBe("ALLOW");
    expect(result.policyId).toBe("allow-test");
  });

  it("a matching BLOCK rule produces BLOCK", async () => {
    await createPolicyVersion({
      policyId: "block-test",
      name: "Block test",
      rules: [{ conditions: [{ field: "agentStatus", op: "eq", value: "suspended" }], decision: "BLOCK", reason: "suspended agent" }],
    });
    const result = await evaluatePolicyEngine(testAction(), { agentStatus: "suspended" });
    expect(result.decision).toBe("BLOCK");
  });

  it("a matching APPROVAL rule produces APPROVAL — spec's own worked example, adapted to Clarion's domain", async () => {
    await createPolicyVersion({
      policyId: "cost-approval",
      name: "High cost requires approval",
      rules: [{ conditions: [{ field: "requestedCost", op: "gt", value: 1.0 }], decision: "APPROVAL", reason: "High-cost request requires approval" }],
    });
    const result = await evaluatePolicyEngine(testAction({ requestedCost: 27.0 }));
    expect(result.decision).toBe("APPROVAL");
    expect(result.matchedRules[0].reason).toContain("requires approval");
  });
});

describe("Policy engine — precedence (BLOCK > APPROVAL > ALLOW)", () => {
  it("BLOCK overrides a matching ALLOW", async () => {
    await createPolicyVersion({ policyId: "prec-allow", name: "allow", rules: [{ conditions: [{ field: "environment", op: "eq", value: "production" }], decision: "ALLOW", reason: "allow" }] });
    await createPolicyVersion({ policyId: "prec-block", name: "block", rules: [{ conditions: [{ field: "environment", op: "eq", value: "production" }], decision: "BLOCK", reason: "block" }] });
    const result = await evaluatePolicyEngine(testAction());
    expect(result.decision).toBe("BLOCK");
  });

  it("APPROVAL overrides a matching ALLOW but not a matching BLOCK", async () => {
    await createPolicyVersion({ policyId: "prec-allow2", name: "allow", rules: [{ conditions: [{ field: "environment", op: "eq", value: "production" }], decision: "ALLOW", reason: "allow" }] });
    await createPolicyVersion({ policyId: "prec-approval", name: "approval", rules: [{ conditions: [{ field: "environment", op: "eq", value: "production" }], decision: "APPROVAL", reason: "approval" }] });
    const result = await evaluatePolicyEngine(testAction());
    expect(result.decision).toBe("APPROVAL");
  });
});

describe("Policy engine — default-deny is an explicit opt-in, not implicit (regression test for a real design bug caught before shipping)", () => {
  it("CRITICAL: a narrow policy that only flags one condition does NOT block unrelated requests it doesn't match", async () => {
    await createPolicyVersion({
      policyId: "narrow-cost-policy",
      name: "Flag expensive requests",
      defaultDeny: false, // the fix — this must default to false
      rules: [{ conditions: [{ field: "requestedCost", op: "gt", value: 1000 }], decision: "APPROVAL", reason: "very expensive" }],
    });
    // A cheap, completely unrelated request must still be ALLOWed —
    // an earlier design would have blocked this, since SOME policy
    // existed and its one rule didn't match.
    const result = await evaluatePolicyEngine(testAction({ requestedCost: 0.001 }));
    expect(result.decision).toBe("ALLOW");
  });

  it("a policy with defaultDeny=true correctly denies when nothing matches", async () => {
    await createPolicyVersion({
      policyId: "protected-scope-policy",
      name: "Protected scope",
      defaultDeny: true,
      rules: [{ conditions: [{ field: "agentStatus", op: "eq", value: "active" }], decision: "ALLOW", reason: "active agents ok" }],
    });
    const result = await evaluatePolicyEngine(testAction(), { agentStatus: "suspended" });
    expect(result.decision).toBe("BLOCK");
    expect(result.reason).toContain("default-deny");
  });
});

describe("Policy engine — scope filtering", () => {
  it("a policy scoped to 'production' does not apply to a 'staging' action", async () => {
    await createPolicyVersion({
      policyId: "prod-only-policy",
      name: "Production only",
      scope: "production",
      defaultDeny: true,
      rules: [],
    });
    const stagingResult = await evaluatePolicyEngine(testAction({ environment: "staging" }));
    // The production-scoped policy shouldn't even be considered for a staging action
    expect(stagingResult.policyId).not.toBe("prod-only-policy");
  });
});

describe("Policy engine — versioning", () => {
  it("creating a new version archives the old one, and evaluation only uses the active version", async () => {
    await createPolicyVersion({
      policyId: "versioned-policy",
      name: "V1",
      rules: [{ conditions: [{ field: "environment", op: "eq", value: "production" }], decision: "BLOCK", reason: "v1 blocks" }],
    });
    const v1Result = await evaluatePolicyEngine(testAction());
    expect(v1Result.decision).toBe("BLOCK");
    expect(v1Result.policyVersion).toBe(1);

    await createPolicyVersion({
      policyId: "versioned-policy",
      name: "V2",
      rules: [{ conditions: [{ field: "environment", op: "eq", value: "production" }], decision: "ALLOW", reason: "v2 allows" }],
    });
    const v2Result = await evaluatePolicyEngine(testAction());
    expect(v2Result.decision).toBe("ALLOW");
    expect(v2Result.policyVersion).toBe(2);
  });
});

describe("Policy engine — dry-run has no side effects", () => {
  it("dryRunPolicyEngine produces a decision without recording any governance event", async () => {
    await createPolicyVersion({
      policyId: "dry-run-test-policy",
      name: "Dry run test",
      rules: [{ conditions: [{ field: "environment", op: "eq", value: "production" }], decision: "BLOCK", reason: "test" }],
    });
    const before = await getGovernanceEvents("client-a");
    const result = await dryRunPolicyEngine(testAction());
    expect(result.decision).toBe("BLOCK");
    const after = await getGovernanceEvents("client-a");
    expect(after.length).toBe(before.length); // no new event recorded
  });
});

describe("Dry-run — regression test for a real bug (actionType was hardcoded to model_call)", () => {
  it("dry-run can actually evaluate a tool_call policy — previously impossible since actionType was hardcoded", async () => {
    const { POST } = await import("@/app/api/policies/dry-run/route");
    const { postRequest } = await import("../../test/helpers");
    await createPolicyVersion({
      policyId: "dry-run-tool-call-test",
      name: "SEND_EXTERNAL requires approval",
      rules: [{ conditions: [{ field: "toolActionClass", op: "eq", value: "SEND_EXTERNAL" }], decision: "APPROVAL", reason: "test" }],
    });
    const res = await POST(
      postRequest("/api/policies/dry-run", { agentId: "test-agent", actionType: "tool_call", toolActionClass: "SEND_EXTERNAL" })
    );
    const data = await res.json();
    expect(data.result.decision).toBe("APPROVAL");
    expect(data.testedAction.actionType).toBe("tool_call");
  });

  it("dry-run correctly evaluates multi-condition (AND) rules — both must match to trigger the decision", async () => {
    const { POST } = await import("@/app/api/policies/dry-run/route");
    const { postRequest } = await import("../../test/helpers");
    await createPolicyVersion({
      policyId: "dry-run-multi-cond-test",
      name: "Sensitive data leaving externally",
      rules: [
        {
          conditions: [
            { field: "dlpFlagCount", op: "gt", value: 0 },
            { field: "toolActionClass", op: "eq", value: "SEND_EXTERNAL" },
          ],
          decision: "APPROVAL",
          reason: "test",
        },
      ],
    });

    const onlyOneMatches = await POST(
      postRequest("/api/policies/dry-run", { agentId: "test-agent", actionType: "tool_call", dlpFlagCount: 3, toolActionClass: "READ" })
    );
    expect((await onlyOneMatches.json()).result.decision).not.toBe("APPROVAL");

    const bothMatch = await POST(
      postRequest("/api/policies/dry-run", { agentId: "test-agent", actionType: "tool_call", dlpFlagCount: 3, toolActionClass: "SEND_EXTERNAL" })
    );
    expect((await bothMatch.json()).result.decision).toBe("APPROVAL");
  });
});
