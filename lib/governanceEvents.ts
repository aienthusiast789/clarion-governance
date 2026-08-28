import { randomUUID } from "crypto";
import { getPool, ensureSchema } from "./pgClient";
import { GovernanceAction, GovernanceEventRecord, GovernanceDecision, GovernanceEventType } from "./types";

/**
 * Unified governance event stream. This is the audit trail the spec asks
 * for — correlated by trace_id/parent_trace_id, decision/policy fields
 * ready for Phase 2's Policy Engine to start populating.
 *
 * Written ADDITIVELY, alongside the existing events/blocked_spawns/
 * clarity_blocks tables, not instead of them — this is a deliberate Phase
 * 1 scoping decision (see docs/DOCUMENTATION.md): migrating the dashboard
 * and existing tests off those tables is real, separate work with its own
 * regression risk, and doing it silently inside "add the audit trail"
 * would violate the instruction to preserve currently working
 * functionality. The unified stream exists and is fully populated from
 * day one; what reads from it can expand in later phases.
 */

function rowToGovernanceEvent(row: Record<string, unknown>): GovernanceEventRecord {
  return {
    eventId: row.event_id as string,
    traceId: row.trace_id as string,
    parentTraceId: (row.parent_trace_id as string) ?? null,
    clientId: row.client_id as string,
    agentId: row.agent_id as string,
    eventType: row.event_type as GovernanceEventType,
    action: row.action as GovernanceAction,
    decision: (row.decision as GovernanceDecision) ?? null,
    policyId: (row.policy_id as string) ?? null,
    policyVersion: (row.policy_version as number) ?? null,
    findings: (row.findings as Record<string, unknown>) ?? null,
    costUsd: (row.cost_usd as number) ?? null,
    timestamp: (row.timestamp as Date).toISOString(),
  };
}

export async function recordGovernanceEvent(params: {
  traceId: string;
  parentTraceId?: string;
  clientId: string;
  agentId: string;
  eventType: GovernanceEventType;
  action: GovernanceAction;
  decision?: GovernanceDecision;
  policyId?: string;
  policyVersion?: number;
  findings?: Record<string, unknown>;
  costUsd?: number;
}): Promise<GovernanceEventRecord> {
  await ensureSchema();
  const eventId = randomUUID();
  const timestamp = new Date().toISOString();

  await getPool().query(
    `INSERT INTO governance_events (
      event_id, trace_id, parent_trace_id, client_id, agent_id, event_type,
      action, decision, policy_id, policy_version, findings, cost_usd, timestamp
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      eventId,
      params.traceId,
      params.parentTraceId ?? null,
      params.clientId,
      params.agentId,
      params.eventType,
      JSON.stringify(params.action),
      params.decision ?? null,
      params.policyId ?? null,
      params.policyVersion ?? null,
      params.findings ? JSON.stringify(params.findings) : null,
      params.costUsd ?? null,
      timestamp,
    ]
  );

  return {
    eventId,
    traceId: params.traceId,
    parentTraceId: params.parentTraceId ?? null,
    clientId: params.clientId,
    agentId: params.agentId,
    eventType: params.eventType,
    action: params.action,
    decision: params.decision ?? null,
    policyId: params.policyId ?? null,
    policyVersion: params.policyVersion ?? null,
    findings: params.findings ?? null,
    costUsd: params.costUsd ?? null,
    timestamp,
  };
}

export async function getGovernanceEvents(clientId: string, limit = 200): Promise<GovernanceEventRecord[]> {
  await ensureSchema();
  const result = await getPool().query(
    "SELECT * FROM governance_events WHERE client_id = $1 ORDER BY timestamp DESC LIMIT $2",
    [clientId, limit]
  );
  return result.rows.map(rowToGovernanceEvent);
}

export async function getGovernanceEventsByTrace(traceId: string): Promise<GovernanceEventRecord[]> {
  await ensureSchema();
  const result = await getPool().query(
    "SELECT * FROM governance_events WHERE trace_id = $1 ORDER BY timestamp ASC",
    [traceId]
  );
  return result.rows.map(rowToGovernanceEvent);
}

export async function countGovernanceEvents(clientId: string): Promise<number> {
  await ensureSchema();
  const result = await getPool().query("SELECT COUNT(*) FROM governance_events WHERE client_id = $1", [clientId]);
  return parseInt(result.rows[0].count, 10);
}
