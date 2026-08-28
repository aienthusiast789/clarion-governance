"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/Badge";
import { GovernanceEventRecord } from "@/lib/types";

/**
 * Minimal governance event listing — enough to see and verify what
 * Phase 1 is actually recording. Deliberately NOT the full Trace Explorer
 * (filters, search, export, retention, correlated multi-event trace view)
 * the spec describes — that's Phase 5's scope, and building it now would
 * mean designing it against a decision shape that doesn't exist yet
 * (Phase 2's Policy Engine hasn't been built, so decision/policyId/
 * policyVersion are still mostly ALLOW/BLOCK from the existing pipeline
 * stages, not real policy evaluations).
 */
export default function GovernancePage() {
  const [events, setEvents] = useState<GovernanceEventRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/governance-events")
      .then((r) => r.json())
      .then((data) => setEvents(data.events ?? []))
      .finally(() => setLoading(false));
  }, []);

  function decisionTone(decision: string | null): "safe" | "risk" | "warn" | "info" {
    if (decision === "ALLOW") return "safe";
    if (decision === "BLOCK") return "risk";
    if (decision === "APPROVAL") return "warn";
    return "info";
  }

  return (
    <div className="max-w-6xl mx-auto px-6 py-10">
      <h1 className="text-ink text-lg font-medium mb-1">Governance events</h1>
      <p className="text-ink-dim text-sm mb-6 max-w-2xl">
        The unified audit stream — every governance decision across Gateway, Pre-flight, and MCP, correlated by
        trace ID. Phase 1 of 6: identity resolution and event recording are live; decisions are still mostly
        ALLOW/BLOCK from the existing pipeline stages, not yet from a real Policy Engine — that&apos;s Phase 2.
      </p>

      <div className="border border-line rounded-lg bg-surface overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-ink-faint text-xs font-mono uppercase tracking-wide">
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
                <td colSpan={6} className="px-5 py-6 text-center text-ink-faint text-sm">
                  Loading…
                </td>
              </tr>
            ) : events.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-5 py-6 text-center text-ink-faint text-sm">
                  No governance events yet — send a request through the Live console to see one here.
                </td>
              </tr>
            ) : (
              events.map((e) => (
                <tr key={e.eventId} className="border-b border-line last:border-0">
                  <td className="px-5 py-2.5 text-ink-faint text-xs font-mono">
                    {new Date(e.timestamp).toLocaleTimeString()}
                  </td>
                  <td className="px-5 py-2.5 text-ink-dim font-mono text-xs" title={e.traceId}>
                    {e.traceId.slice(0, 8)}…
                  </td>
                  <td className="px-5 py-2.5 text-ink font-mono text-xs">{e.agentId}</td>
                  <td className="px-5 py-2.5 text-ink-dim text-xs font-mono">{e.eventType}</td>
                  <td className="px-5 py-2.5">
                    {e.decision ? <Badge tone={decisionTone(e.decision)}>{e.decision}</Badge> : <span className="text-ink-faint text-xs">—</span>}
                  </td>
                  <td className="px-5 py-2.5 text-ink-dim text-xs font-mono">
                    {e.costUsd !== null ? `$${e.costUsd.toFixed(6)}` : "—"}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
