import { describe, it, expect } from "vitest";
import { randomUUID } from "crypto";
import { redactSensitiveData } from "@/lib/dlp";
import { getTraceTimeline, searchGovernanceEvents, eventsToCsv, HIDDEN_TEXT } from "@/lib/traceExplorer";
import { recordGovernanceEvent } from "@/lib/governanceEvents";
import { GovernanceAction } from "@/lib/types";
import { getPool } from "@/lib/pgClient";
import { purgeOlderThan } from "@/lib/retention";

function testAction(overrides: Partial<GovernanceAction> = {}): GovernanceAction {
  return {
    traceId: "t1",
    timestamp: new Date().toISOString(),
    actor: "client-a",
    agentId: "agent-1",
    environment: "production",
    actionType: "model_call",
    ...overrides,
  };
}

describe("Phase 5 — redaction", () => {
  it("masks sensitive spans while leaving the rest of the text intact", () => {
    const text = "Contact john.doe@example.com about the order.";
    const redacted = redactSensitiveData(text);
    expect(redacted).toContain("[REDACTED:email]");
    expect(redacted).toContain("about the order");
    expect(redacted).not.toContain("john.doe@example.com");
  });

  it("text with nothing sensitive is returned unchanged", () => {
    const text = "This is a completely ordinary sentence.";
    expect(redactSensitiveData(text)).toBe(text);
  });
});

describe("Phase 5 — trace timeline correlation and redaction", () => {
  it("an unauthorized viewer sees no text for a trace containing sensitive data", async () => {
    await recordGovernanceEvent({
      traceId: "redact-trace-1",
      clientId: "client-r",
      agentId: "agent-1",
      eventType: "clarity_block",
      action: testAction({ traceId: "redact-trace-1" }),
      decision: "BLOCK",
      costUsd: 0,
    });
    await getPool().query(
      `INSERT INTO clarity_blocks (id, timestamp, client_id, agent_id, prompt, reason, question, trace_id)
       VALUES ($1, now(), 'client-r', 'agent-1', 'Contact me at test@example.com about this', 'too short', null, 'redact-trace-1')`,
      [randomUUID()]
    );

    const unauthorized = await getTraceTimeline("redact-trace-1", false);
    expect(unauthorized[0].detail?.prompt).toBe(HIDDEN_TEXT);
    expect(unauthorized[0].redacted).toBe(true);

    const authorized = await getTraceTimeline("redact-trace-1", true);
    expect(authorized[0].detail?.prompt).toContain("test@example.com");
    expect(authorized[0].redacted).toBe(false);
  });

  it("ordinary text is hidden from an unauthorized viewer too, and shown to an authorized one", async () => {
    await recordGovernanceEvent({
      traceId: "no-redact-trace-1",
      clientId: "client-r2",
      agentId: "agent-1",
      eventType: "clarity_block",
      action: testAction({ traceId: "no-redact-trace-1" }),
      decision: "BLOCK",
      costUsd: 0,
    });
    await getPool().query(
      `INSERT INTO clarity_blocks (id, timestamp, client_id, agent_id, prompt, reason, question, trace_id)
       VALUES ($1, now(), 'client-r2', 'agent-1', 'help me', 'too short', null, 'no-redact-trace-1')`,
      [randomUUID()]
    );

    const result = await getTraceTimeline("no-redact-trace-1", false);
    expect(result[0].redacted).toBe(true);
    expect(result[0].detail?.prompt).toBe(HIDDEN_TEXT);
    const authorized = await getTraceTimeline("no-redact-trace-1", true);
    expect(authorized[0].detail?.prompt).toBe("help me");
  });
});

describe("Phase 5 — filters and search", () => {
  it("filters by agentId", async () => {
    await recordGovernanceEvent({
      traceId: "filter-1",
      clientId: "client-filter",
      agentId: "agent-alpha",
      eventType: "model_call_completed",
      action: testAction({ traceId: "filter-1", agentId: "agent-alpha" }),
      decision: "ALLOW",
    });
    await recordGovernanceEvent({
      traceId: "filter-2",
      clientId: "client-filter",
      agentId: "agent-beta",
      eventType: "model_call_completed",
      action: testAction({ traceId: "filter-2", agentId: "agent-beta" }),
      decision: "ALLOW",
    });

    const results = await searchGovernanceEvents("client-filter", { agentId: "agent-alpha" });
    expect(results.length).toBe(1);
    expect(results[0].agentId).toBe("agent-alpha");
  });

  it("filters by decision", async () => {
    await recordGovernanceEvent({
      traceId: "filter-3",
      clientId: "client-filter2",
      agentId: "agent-1",
      eventType: "clarity_block",
      action: testAction({ traceId: "filter-3" }),
      decision: "BLOCK",
    });
    await recordGovernanceEvent({
      traceId: "filter-4",
      clientId: "client-filter2",
      agentId: "agent-1",
      eventType: "model_call_completed",
      action: testAction({ traceId: "filter-4" }),
      decision: "ALLOW",
    });

    const blocked = await searchGovernanceEvents("client-filter2", { decision: "BLOCK" });
    expect(blocked.every((e) => e.decision === "BLOCK")).toBe(true);
  });

  it("search matches against agentId and traceId", async () => {
    await recordGovernanceEvent({
      traceId: "searchable-trace-xyz",
      clientId: "client-search",
      agentId: "special-search-agent",
      eventType: "model_call_completed",
      action: testAction({ traceId: "searchable-trace-xyz", agentId: "special-search-agent" }),
      decision: "ALLOW",
    });
    const results = await searchGovernanceEvents("client-search", { search: "special-search-agent" });
    expect(results.length).toBeGreaterThan(0);
  });
});

describe("Phase 5 — CSV export", () => {
  it("produces a header row plus one row per event, with proper quoting", () => {
    const csv = eventsToCsv([
      {
        eventId: "e1",
        traceId: "t1",
        parentTraceId: null,
        clientId: "c1",
        agentId: "agent-1",
        eventType: "model_call_completed",
        action: testAction(),
        decision: "ALLOW",
        policyId: null,
        policyVersion: null,
        findings: null,
        costUsd: 0.001,
        timestamp: "2026-01-01T00:00:00.000Z",
      },
    ]);
    const lines = csv.split("\n");
    expect(lines[0]).toBe("timestamp,trace_id,agent_id,event_type,decision,policy_id,policy_version,cost_usd");
    expect(lines[1]).toContain("agent-1");
    expect(lines[1]).toContain("ALLOW");
  });
});

describe("Phase 5 — append-only guarantee", () => {
  it("a direct UPDATE against governance_events is rejected by the database trigger", async () => {
    const record = await recordGovernanceEvent({
      traceId: "immutable-test",
      clientId: "client-immutable",
      agentId: "agent-1",
      eventType: "model_call_completed",
      action: testAction({ traceId: "immutable-test" }),
      decision: "ALLOW",
    });
    await expect(getPool().query("UPDATE governance_events SET decision = 'BLOCK' WHERE event_id = $1", [record.eventId])).rejects.toThrow(
      /append-only/
    );
  });

  it("a direct DELETE against governance_events is rejected too", async () => {
    const record = await recordGovernanceEvent({
      traceId: "immutable-test-2",
      clientId: "client-immutable2",
      agentId: "agent-1",
      eventType: "model_call_completed",
      action: testAction({ traceId: "immutable-test-2" }),
      decision: "ALLOW",
    });
    await expect(getPool().query("DELETE FROM governance_events WHERE event_id = $1", [record.eventId])).rejects.toThrow(/append-only/);
  });

  it("purgeOlderThan is the one path that CAN delete — verified it actually works, not just that direct deletes are blocked", async () => {
    // A record timestamped far in the past, inserted directly so we
    // control its timestamp precisely (recordGovernanceEvent always uses "now").
    await getPool().query(
      `INSERT INTO governance_events (event_id, trace_id, client_id, agent_id, event_type, action, decision, cost_usd, timestamp)
       VALUES ($1, 'old-trace', 'client-purge-test', 'agent-1', 'model_call_completed', '{}', 'ALLOW', 0, now() - interval '200 days')`,
      [randomUUID()]
    );
    const result = await purgeOlderThan(90);
    expect(result.deletedEvents).toBeGreaterThanOrEqual(1);

    const stillThere = await getPool().query("SELECT 1 FROM governance_events WHERE trace_id = 'old-trace'");
    expect(stillThere.rowCount).toBe(0);
  });

  it("purgeOlderThan refuses a window under 1 day — guards against purging everything by accident", async () => {
    await expect(purgeOlderThan(0)).rejects.toThrow(/at least 1 day/);
  });
});
