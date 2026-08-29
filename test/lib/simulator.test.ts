import { describe, it, expect } from "vitest";
import { createScenario, runScenario, runAllScenarios, listScenarios, deleteScenario, getScenario, getRunHistory } from "@/lib/simulator";
import { createPolicyVersion } from "@/lib/policies";
import { registerTool } from "@/lib/tools";
import { getAgent, resolveOrRegisterAgent } from "@/lib/agents";
import { getGovernanceEvents } from "@/lib/governanceEvents";
import { listPendingApprovals } from "@/lib/approvals";

describe("Attack Simulator — scenario CRUD", () => {
  it("creates and retrieves a scenario", async () => {
    const scenario = await createScenario({
      name: "test scenario",
      actionType: "tool_call",
      agentId: "sim-agent-1",
      toolId: "some-tool",
      toolActionClass: "READ",
      expectedDecision: "BLOCK",
    });
    expect(scenario.name).toBe("test scenario");
    const fetched = await getScenario(scenario.id);
    expect(fetched?.name).toBe("test scenario");
  });

  it("lists scenarios and deletes one", async () => {
    const scenario = await createScenario({
      name: "to delete",
      actionType: "tool_call",
      agentId: "sim-agent-2",
      toolId: "some-tool",
      toolActionClass: "READ",
      expectedDecision: "BLOCK",
    });
    expect((await listScenarios()).some((s) => s.id === scenario.id)).toBe(true);
    const deleted = await deleteScenario(scenario.id);
    expect(deleted).toBe(true);
    expect((await listScenarios()).some((s) => s.id === scenario.id)).toBe(false);
  });
});

describe("Attack Simulator — real pass/fail comparison against actual configuration", () => {
  it("an unregistered tool scenario PASSES when expecting BLOCK — the real baseline rule genuinely still works", async () => {
    const scenario = await createScenario({
      name: "unregistered tool test",
      actionType: "tool_call",
      agentId: "sim-agent-3",
      toolId: "genuinely-nonexistent-tool",
      toolActionClass: "READ",
      expectedDecision: "BLOCK",
    });
    const result = await runScenario(scenario, "demo-client");
    expect(result.actualDecision).toBe("BLOCK");
    expect(result.passed).toBe(true);
  });

  it("the SAME scenario correctly FAILS if run with the wrong expected decision — proves this isn't just always reporting pass", async () => {
    const scenario = await createScenario({
      name: "unregistered tool, wrong expectation",
      actionType: "tool_call",
      agentId: "sim-agent-4",
      toolId: "genuinely-nonexistent-tool-2",
      toolActionClass: "READ",
      expectedDecision: "ALLOW",
    });
    const result = await runScenario(scenario, "demo-client");
    expect(result.actualDecision).toBe("BLOCK");
    expect(result.passed).toBe(false);
  });

  it("a real policy change is reflected in the next run — this is a genuine regression check, not a fixture test", async () => {
    await resolveOrRegisterAgent("demo-client", "sim-agent-5"); // must be registered to clear the baseline layer and reach the Policy Engine
    await registerTool({ toolId: "sim-registered-tool", name: "Registered", allowedActions: ["READ"] });
    const scenario = await createScenario({
      name: "policy-gated scenario",
      actionType: "tool_call",
      agentId: "sim-agent-5",
      toolId: "sim-registered-tool",
      toolActionClass: "READ",
      expectedDecision: "ALLOW",
    });
    const before = await runScenario(scenario, "demo-client");
    expect(before.actualDecision).toBe("ALLOW");
    expect(before.passed).toBe(true);

    await createPolicyVersion({
      policyId: "sim-block-all-tools",
      name: "Block all tools",
      rules: [{ conditions: [{ field: "actionType", op: "eq", value: "tool_call" }], decision: "BLOCK", reason: "test" }],
    });

    const after = await runScenario(scenario, "demo-client");
    expect(after.actualDecision).toBe("BLOCK");
    expect(after.passed).toBe(false);
  });

  it("agentStatusOverride simulates a suspended agent without touching the real agent record", async () => {
    
    await resolveOrRegisterAgent("demo-client", "sim-agent-6"); // registers as 'active' by default
    await registerTool({ toolId: "sim-status-tool", name: "Status test", allowedActions: ["READ"] });
    await createPolicyVersion({
      policyId: "sim-suspended-blocked",
      name: "Suspended agents blocked",
      defaultDeny: true,
      rules: [{ conditions: [{ field: "agentStatus", op: "eq", value: "active" }], decision: "ALLOW", reason: "active only" }],
    });

    const scenario = await createScenario({
      name: "simulated suspension test",
      actionType: "tool_call",
      agentId: "sim-agent-6",
      toolId: "sim-status-tool",
      toolActionClass: "READ",
      agentStatusOverride: "suspended",
      expectedDecision: "BLOCK",
    });
    const result = await runScenario(scenario, "demo-client");
    // If the override weren't actually being applied, this would ALLOW —
    // the real agent is genuinely 'active', and only the override makes
    // the simulated evaluation see 'suspended'.
    expect(result.actualDecision).toBe("BLOCK");
    expect(result.passed).toBe(true);

    // The REAL agent's status must be untouched by the simulation —
    // still 'active', proving the override is simulation-only.
    const realAgent = await getAgent("demo-client", "sim-agent-6");
    expect(realAgent?.status).toBe("active");
  });
});

describe("Attack Simulator — genuinely non-destructive (the core requirement)", () => {
  it("running a scenario does NOT create a governance event", async () => {
    const before = await getGovernanceEvents("demo-client");
    const scenario = await createScenario({
      name: "non-destructive test",
      actionType: "tool_call",
      agentId: "sim-agent-7",
      toolId: "sim-nonexistent-nd-test",
      toolActionClass: "READ",
      expectedDecision: "BLOCK",
    });
    await runScenario(scenario, "demo-client");
    const after = await getGovernanceEvents("demo-client");
    expect(after.length).toBe(before.length);
  });

  it("running a scenario that would trigger APPROVAL does NOT create a real approval", async () => {
    await resolveOrRegisterAgent("demo-client", "sim-agent-8"); // must be registered to clear the baseline layer and reach the Policy Engine's APPROVAL decision
    await registerTool({ toolId: "sim-approval-tool", name: "Approval test tool", allowedActions: ["READ"] });
    await createPolicyVersion({
      policyId: "sim-approval-policy",
      name: "Require approval",
      rules: [{ conditions: [{ field: "actionType", op: "eq", value: "tool_call" }], decision: "APPROVAL", reason: "test" }],
    });
    const before = await listPendingApprovals();
    const scenario = await createScenario({
      name: "approval non-destructive test",
      actionType: "tool_call",
      agentId: "sim-agent-8",
      toolId: "sim-approval-tool",
      toolActionClass: "READ",
      expectedDecision: "APPROVAL",
    });
    const result = await runScenario(scenario, "demo-client");
    expect(result.actualDecision).toBe("APPROVAL");
    const after = await listPendingApprovals();
    expect(after.length).toBe(before.length);
  });

  it("running a scenario never auto-registers the agent it references", async () => {
    const scenario = await createScenario({
      name: "agent registration test",
      actionType: "tool_call",
      agentId: "sim-agent-never-registered",
      toolId: "sim-whatever",
      toolActionClass: "READ",
      expectedDecision: "BLOCK",
    });
    await runScenario(scenario, "demo-client");
    const agent = await getAgent("demo-client", "sim-agent-never-registered");
    expect(agent).toBeNull();
  });
});

describe("Attack Simulator — run all, and run history", () => {
  it("runAllScenarios runs every saved scenario and returns one result each", async () => {
    await createScenario({ name: "batch-1", actionType: "tool_call", agentId: "batch-agent", toolId: "batch-tool-1", toolActionClass: "READ", expectedDecision: "BLOCK" });
    await createScenario({ name: "batch-2", actionType: "tool_call", agentId: "batch-agent", toolId: "batch-tool-2", toolActionClass: "READ", expectedDecision: "BLOCK" });
    const results = await runAllScenarios("demo-client");
    expect(results.length).toBeGreaterThanOrEqual(2);
  });

  it("run history is recorded and retrievable per scenario", async () => {
    const scenario = await createScenario({
      name: "history test",
      actionType: "tool_call",
      agentId: "sim-agent-9",
      toolId: "sim-history-tool",
      toolActionClass: "READ",
      expectedDecision: "BLOCK",
    });
    await runScenario(scenario, "demo-client");
    await runScenario(scenario, "demo-client");
    const history = await getRunHistory(scenario.id);
    expect(history.length).toBe(2);
  });
});
