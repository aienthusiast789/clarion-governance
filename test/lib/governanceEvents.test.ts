import { describe, it, expect } from "vitest";
import { recordGovernanceEvent, getGovernanceEvents, getGovernanceEventsByTrace, countGovernanceEvents } from "@/lib/governanceEvents";
import { GovernanceAction } from "@/lib/types";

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

describe("Governance event stream — Phase 1", () => {
  it("records an event and returns it with a generated eventId", async () => {
    const record = await recordGovernanceEvent({
      traceId: "trace-1",
      clientId: "client-a",
      agentId: "agent-1",
      eventType: "model_call_completed",
      action: testAction(),
      decision: "ALLOW",
      costUsd: 0.01,
    });
    expect(record.eventId).toBeTruthy();
    expect(record.decision).toBe("ALLOW");
  });

  it("retrieves events scoped to a client", async () => {
    await recordGovernanceEvent({
      traceId: "trace-2",
      clientId: "client-scoped",
      agentId: "agent-1",
      eventType: "model_call_completed",
      action: testAction({ traceId: "trace-2" }),
      decision: "ALLOW",
    });
    await recordGovernanceEvent({
      traceId: "trace-3",
      clientId: "other-client",
      agentId: "agent-1",
      eventType: "model_call_completed",
      action: testAction({ traceId: "trace-3" }),
      decision: "ALLOW",
    });

    const events = await getGovernanceEvents("client-scoped");
    expect(events.length).toBe(1);
    expect(events[0].traceId).toBe("trace-2");
  });

  it("correlates multiple events sharing the same trace_id", async () => {
    await recordGovernanceEvent({
      traceId: "shared-trace",
      clientId: "client-b",
      agentId: "agent-1",
      eventType: "preflight_check",
      action: testAction({ traceId: "shared-trace" }),
      decision: "ALLOW",
    });
    await recordGovernanceEvent({
      traceId: "shared-trace",
      clientId: "client-b",
      agentId: "agent-1",
      eventType: "model_call_completed",
      action: testAction({ traceId: "shared-trace" }),
      decision: "ALLOW",
    });

    const events = await getGovernanceEventsByTrace("shared-trace");
    expect(events.length).toBe(2);
    expect(events.map((e) => e.eventType)).toEqual(["preflight_check", "model_call_completed"]);
  });

  it("records BLOCK decisions with findings, not just ALLOW", async () => {
    const record = await recordGovernanceEvent({
      traceId: "trace-block",
      clientId: "client-c",
      agentId: "agent-1",
      eventType: "clarity_block",
      action: testAction({ traceId: "trace-block" }),
      decision: "BLOCK",
      findings: { reason: "too short" },
      costUsd: 0,
    });
    expect(record.decision).toBe("BLOCK");
    expect(record.findings).toEqual({ reason: "too short" });
  });

  it("countGovernanceEvents matches the actual number recorded", async () => {
    const before = await countGovernanceEvents("client-count-test");
    expect(before).toBe(0);
    await recordGovernanceEvent({
      traceId: "trace-count",
      clientId: "client-count-test",
      agentId: "agent-1",
      eventType: "model_call_completed",
      action: testAction({ traceId: "trace-count" }),
      decision: "ALLOW",
    });
    const after = await countGovernanceEvents("client-count-test");
    expect(after).toBe(1);
  });
});
