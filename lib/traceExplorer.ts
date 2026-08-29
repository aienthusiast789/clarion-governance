import { getGovernanceEvents, getGovernanceEventsByTrace } from "./governanceEvents";
import { getEvents } from "./db";
import { getClarityBlockByTraceId } from "./clarityBlocks";
import { getBlockedSpawnByTraceId } from "./blockedSpawns";
import { redactSensitiveData, scanForSensitiveData } from "./dlp";
import { GovernanceEventRecord } from "./types";

/**
 * The unifying read layer Phase 5 needs. governance_events (Phase 1) only
 * stores a normalized Action, not full prompt/response text — that lives
 * in whichever legacy table actually recorded it (events / clarity_blocks
 * / blocked_spawns), fragmented by event type, exactly the risk flagged
 * in the original repository analysis. Rather than a risky migration of
 * those tables, this module correlates them by trace_id at read time —
 * additive, no existing table touched.
 */

export interface TraceDetailEntry {
  eventId: string;
  traceId: string;
  parentTraceId: string | null;
  timestamp: string;
  agentId: string;
  eventType: string;
  decision: string | null;
  policyId: string | null;
  policyVersion: number | null;
  costUsd: number | null;
  findings: Record<string, unknown> | null;
  detail: {
    prompt?: string;
    response?: string;
    inputTokens?: number;
    outputTokens?: number;
    question?: string;
    blockReason?: string;
  } | null;
  /** True if this entry's detail contains sensitive data AND was masked for this viewer — spec: "sensitive traces are restricted to authorized users." */
  redacted: boolean;
}

/**
 * Assembles one governance_events row into a rich entry by correlating it
 * with the legacy table its event_type implies. isAuthorized controls
 * whether sensitive prompt/response content is shown raw or redacted —
 * the DLP scan runs regardless, since the flag findings themselves aren't
 * sensitive (only the raw values they were found in are).
 */
async function enrichEvent(event: GovernanceEventRecord, isAuthorized: boolean): Promise<TraceDetailEntry> {
  let detail: TraceDetailEntry["detail"] = null;

  if (event.eventType === "model_call_completed" || event.eventType === "preflight_check") {
    const events = await getEvents(event.clientId);
    const match = events.find((e) => e.id === event.traceId);
    if (match) {
      detail = { prompt: match.originalPrompt, response: match.response, inputTokens: match.inputTokens, outputTokens: match.outputTokens };
    }
  } else if (event.eventType === "clarity_block") {
    const match = await getClarityBlockByTraceId(event.traceId);
    if (match) detail = { prompt: match.prompt, question: match.question ?? undefined };
  } else if (event.eventType === "spawn_block") {
    const match = await getBlockedSpawnByTraceId(event.traceId);
    if (match) detail = { blockReason: match.blockReason };
  } else if (event.eventType === "tool_call_evaluated") {
    // Tool-call arguments already live directly on the Action itself (lib/toolGovernor.ts never had a separate table to fragment into).
    detail = { prompt: JSON.stringify(event.action.arguments ?? {}) };
  }

  let redacted = false;
  if (detail && !isAuthorized) {
    const original = detail;
    const masked: typeof original = { ...original };
    for (const field of ["prompt", "response"] as const) {
      const value = original[field];
      if (typeof value === "string") {
        const flags = scanForSensitiveData(value, "prompt");
        if (flags.length > 0) {
          masked[field] = redactSensitiveData(value);
          redacted = true;
        }
      }
    }
    detail = masked;
  }

  return {
    eventId: event.eventId,
    traceId: event.traceId,
    parentTraceId: event.parentTraceId,
    timestamp: event.timestamp,
    agentId: event.agentId,
    eventType: event.eventType,
    decision: event.decision,
    policyId: event.policyId,
    policyVersion: event.policyVersion,
    costUsd: event.costUsd,
    findings: event.findings,
    detail,
    redacted,
  };
}

/** The full correlated timeline for one trace_id, including any linked "resumed after approval" chain via parentTraceId. */
export async function getTraceTimeline(traceId: string, isAuthorized: boolean): Promise<TraceDetailEntry[]> {
  const events = await getGovernanceEventsByTrace(traceId);
  return Promise.all(events.map((e) => enrichEvent(e, isAuthorized)));
}

export interface GovernanceEventFilters {
  agentId?: string;
  eventType?: string;
  decision?: string;
  from?: string;
  to?: string;
  search?: string;
}

/** Filtered event list for the explorer's main table — filtering happens in application code, not SQL, since the volume this MVP handles doesn't need it and it keeps the filter logic in one readable place rather than building a dynamic query. */
export async function searchGovernanceEvents(clientId: string, filters: GovernanceEventFilters): Promise<GovernanceEventRecord[]> {
  let events = await getGovernanceEvents(clientId, 1000);

  if (filters.agentId) events = events.filter((e) => e.agentId === filters.agentId);
  if (filters.eventType) events = events.filter((e) => e.eventType === filters.eventType);
  if (filters.decision) events = events.filter((e) => e.decision === filters.decision);
  if (filters.from) events = events.filter((e) => e.timestamp >= filters.from!);
  if (filters.to) events = events.filter((e) => e.timestamp <= filters.to!);
  if (filters.search) {
    const term = filters.search.toLowerCase();
    events = events.filter(
      (e) =>
        e.agentId.toLowerCase().includes(term) ||
        e.traceId.toLowerCase().includes(term) ||
        (e.findings ? JSON.stringify(e.findings).toLowerCase().includes(term) : false)
    );
  }
  return events;
}

/** CSV export of a filtered set — one row per governance event, no raw prompt/response content included (that's a per-trace detail lookup, not something to bulk-export by default). */
export function eventsToCsv(events: GovernanceEventRecord[]): string {
  const header = ["timestamp", "trace_id", "agent_id", "event_type", "decision", "policy_id", "policy_version", "cost_usd"];
  const rows = events.map((e) =>
    [e.timestamp, e.traceId, e.agentId, e.eventType, e.decision ?? "", e.policyId ?? "", e.policyVersion ?? "", e.costUsd ?? ""]
      .map((v) => `"${String(v).replace(/"/g, '""')}"`)
      .join(",")
  );
  return [header.join(","), ...rows].join("\n");
}
