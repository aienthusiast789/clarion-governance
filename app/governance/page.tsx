"use client";

import { useEffect, useState, useCallback, Fragment } from "react";
import { Badge } from "@/components/Badge";
import { GovernanceEventRecord } from "@/lib/types";
import { useAdminKey } from "@/lib/useAdminKey";
import { AdminKeyInput } from "@/components/AdminKeyInput";

interface TraceDetailEntry {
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
  detail: { prompt?: string; response?: string; inputTokens?: number; outputTokens?: number; question?: string; blockReason?: string } | null;
  redacted: boolean;
}

/**
 * The real Trace Explorer — filters, search, CSV export, and a full
 * correlated timeline per trace (including a "blocked → approved →
 * executed" chain via parentTraceId, where applicable), replacing
 * Phase 1's flat, unfiltered event listing now that the decision data
 * feeding it (a real Policy Engine, real approval outcomes) actually
 * exists to build a meaningful explorer against.
 */
export default function GovernancePage() {
  const [events, setEvents] = useState<GovernanceEventRecord[]>([]);
  const { adminKey, setAdminKey, adminHeaders } = useAdminKey();
  const [loading, setLoading] = useState(true);
  const [expandedTraceId, setExpandedTraceId] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<TraceDetailEntry[]>([]);
  const [timelineLoading, setTimelineLoading] = useState(false);

  const [agentFilter, setAgentFilter] = useState("");
  const [eventTypeFilter, setEventTypeFilter] = useState("");
  const [decisionFilter, setDecisionFilter] = useState("");
  const [searchFilter, setSearchFilter] = useState("");

  const load = useCallback(() => {
    setLoading(true);
    const params = new URLSearchParams();
    if (agentFilter) params.set("agentId", agentFilter);
    if (eventTypeFilter) params.set("eventType", eventTypeFilter);
    if (decisionFilter) params.set("decision", decisionFilter);
    if (searchFilter) params.set("search", searchFilter);
    fetch(`/api/governance-events?${params.toString()}`)
      .then((r) => r.json())
      .then((data) => setEvents(data.events ?? []))
      .finally(() => setLoading(false));
  }, [agentFilter, eventTypeFilter, decisionFilter, searchFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const fetchTimeline = useCallback(
    async (traceId: string) => {
      setTimelineLoading(true);
      try {
        const res = await fetch(`/api/governance-events?traceId=${traceId}`, { headers: adminHeaders });
        const data = await res.json();
        setTimeline(data.timeline ?? []);
      } finally {
        setTimelineLoading(false);
      }
    },
    [adminHeaders]
  );

  async function toggleTrace(traceId: string) {
    if (expandedTraceId === traceId) {
      setExpandedTraceId(null);
      return;
    }
    setExpandedTraceId(traceId);
    await fetchTimeline(traceId);
  }

  // Re-fetch the currently-open trace if the admin key changes mid-session
  // — e.g. you expand a redacted trace, then enter the key — without this,
  // you'd have to collapse and re-expand to see the unredacted version.
  useEffect(() => {
    if (expandedTraceId) fetchTimeline(expandedTraceId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminKey]);

  function exportCsv() {
    const params = new URLSearchParams();
    if (agentFilter) params.set("agentId", agentFilter);
    if (eventTypeFilter) params.set("eventType", eventTypeFilter);
    if (decisionFilter) params.set("decision", decisionFilter);
    if (searchFilter) params.set("search", searchFilter);
    params.set("format", "csv");
    window.open(`/api/governance-events?${params.toString()}`, "_blank");
  }

  function decisionTone(decision: string | null): "safe" | "risk" | "warn" | "info" {
    if (decision === "ALLOW") return "safe";
    if (decision === "BLOCK") return "risk";
    if (decision === "APPROVAL") return "warn";
    return "info";
  }

  return (
    <div className="max-w-6xl mx-auto px-6 py-10">
      <h1 className="text-ink text-lg font-medium mb-1">Governance — Trace Explorer</h1>
      <p className="text-ink-dim text-sm mb-6 max-w-2xl">
        Every governance decision across Gateway, Pre-flight, and MCP, correlated by trace ID. Click a row to see
        the full timeline for that trace — including a blocked → approved → executed chain, where applicable.
        Prompt and reply text is hidden unless viewed with admin or reviewer access.
      </p>

      <AdminKeyInput adminKey={adminKey} setAdminKey={setAdminKey} />

      <div className="flex flex-wrap gap-2 mb-4">
        <input
          value={agentFilter}
          onChange={(e) => setAgentFilter(e.target.value)}
          placeholder="Filter by agent"
          className="bg-elevated border border-line-strong rounded px-3 py-1.5 text-xs text-ink font-mono w-40"
        />
        <select
          value={eventTypeFilter}
          onChange={(e) => setEventTypeFilter(e.target.value)}
          className="bg-elevated border border-line-strong rounded px-3 py-1.5 text-xs text-ink"
        >
          <option value="">All event types</option>
          <option value="model_call_completed">model_call_completed</option>
          <option value="clarity_block">clarity_block</option>
          <option value="spawn_block">spawn_block</option>
          <option value="preflight_check">preflight_check</option>
          <option value="tool_call_evaluated">tool_call_evaluated</option>
        </select>
        <select
          value={decisionFilter}
          onChange={(e) => setDecisionFilter(e.target.value)}
          className="bg-elevated border border-line-strong rounded px-3 py-1.5 text-xs text-ink"
        >
          <option value="">All decisions</option>
          <option value="ALLOW">ALLOW</option>
          <option value="BLOCK">BLOCK</option>
          <option value="APPROVAL">APPROVAL</option>
        </select>
        <input
          value={searchFilter}
          onChange={(e) => setSearchFilter(e.target.value)}
          placeholder="Search agent, trace id, findings…"
          className="bg-elevated border border-line-strong rounded px-3 py-1.5 text-xs text-ink w-56"
        />
        <button
          onClick={exportCsv}
          className="text-xs font-mono border border-line-strong text-ink-dim hover:text-ink rounded px-3 py-1.5"
        >
          Export CSV
        </button>
      </div>

      <div className="border border-line rounded-lg bg-surface overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-ink-faint text-xs font-mono uppercase tracking-wide">
              <th className="text-left px-5 py-2 font-medium w-6"></th>
              <th className="text-left px-5 py-2 font-medium">Time</th>
              <th className="text-left px-5 py-2 font-medium">Trace</th>
              <th className="text-left px-5 py-2 font-medium">Agent</th>
              <th className="text-left px-5 py-2 font-medium">Event type</th>
              <th className="text-left px-5 py-2 font-medium">Decision</th>
              <th className="text-left px-5 py-2 font-medium">Cost</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={7} className="px-5 py-6 text-center text-ink-faint text-sm">
                  Loading…
                </td>
              </tr>
            ) : events.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-5 py-6 text-center text-ink-faint text-sm">
                  No governance events match these filters.
                </td>
              </tr>
            ) : (
              events.map((e) => (
                <Fragment key={e.eventId}>
                  <tr
                    onClick={() => toggleTrace(e.traceId)}
                    className="border-b border-line last:border-0 cursor-pointer hover:bg-elevated transition-colors"
                  >
                    <td className="px-5 py-2.5 text-ink-faint text-xs">{expandedTraceId === e.traceId ? "▾" : "▸"}</td>
                    <td className="px-5 py-2.5 text-ink-faint text-xs font-mono">{new Date(e.timestamp).toLocaleTimeString()}</td>
                    <td className="px-5 py-2.5 text-ink-dim font-mono text-xs" title={e.traceId}>
                      {e.traceId.slice(0, 8)}…
                    </td>
                    <td className="px-5 py-2.5 text-ink font-mono text-xs">{e.agentId}</td>
                    <td className="px-5 py-2.5 text-ink-dim text-xs font-mono">{e.eventType}</td>
                    <td className="px-5 py-2.5">
                      {e.decision ? <Badge tone={decisionTone(e.decision)}>{e.decision}</Badge> : <span className="text-ink-faint text-xs">—</span>}
                    </td>
                    <td className="px-5 py-2.5 text-ink-dim text-xs font-mono">{e.costUsd !== null ? `$${e.costUsd.toFixed(6)}` : "—"}</td>
                  </tr>
                  {expandedTraceId === e.traceId && (
                    <tr className="bg-elevated border-b border-line">
                      <td colSpan={7} className="px-5 py-4">
                        {timelineLoading ? (
                          <p className="text-ink-faint text-xs">Loading timeline…</p>
                        ) : (
                          <div className="space-y-3">
                            {timeline.map((t, i) => (
                              <div key={t.eventId} className="border border-line rounded p-3 bg-surface">
                                <div className="flex items-center gap-2 mb-2">
                                  <span className="text-ink-faint text-xs font-mono">{i + 1}.</span>
                                  <span className="text-ink text-xs font-mono">{t.eventType}</span>
                                  {t.decision && <Badge tone={decisionTone(t.decision)}>{t.decision}</Badge>}
                                  {t.policyId && (
                                    <span className="text-ink-faint text-xs font-mono">
                                      policy: {t.policyId} v{t.policyVersion}
                                    </span>
                                  )}
                                  {t.redacted && <Badge tone="warn">text hidden</Badge>}
                                </div>
                                {t.detail?.prompt && (
                                  <p className="text-ink-dim text-xs font-mono mb-1">prompt: {t.detail.prompt.slice(0, 200)}</p>
                                )}
                                {t.detail?.response && (
                                  <p className="text-ink-dim text-xs font-mono mb-1">response: {t.detail.response.slice(0, 200)}</p>
                                )}
                                {t.detail?.blockReason && <p className="text-ink-dim text-xs">reason: {t.detail.blockReason}</p>}
                                {t.detail?.question && <p className="text-ink-dim text-xs">question: {t.detail.question}</p>}
                                {t.findings && <p className="text-ink-faint text-xs font-mono mt-1">{JSON.stringify(t.findings)}</p>}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
