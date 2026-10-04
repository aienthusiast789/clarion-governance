"use client";

import { useEffect, useState } from "react";
import {
  COMPLIANCE_CONTROLS,
  FRAMEWORK_LABELS,
  Framework,
  controlsForFramework,
  computeCoverage,
  ControlStatus,
} from "@/lib/complianceControls";
import { Badge } from "@/components/Badge";
import { useAdminKey } from "@/lib/useAdminKey";

const FRAMEWORKS: Framework[] = ["soc2", "iso42001", "eu_ai_act", "nist_ai_rmf", "hipaa", "gdpr"];

function statusBadge(status: ControlStatus) {
  switch (status) {
    case "implemented":
      return <Badge tone="safe">Implemented</Badge>;
    case "partial":
      return <Badge tone="warn">Partial</Badge>;
    case "gap":
      return <Badge tone="risk">Gap</Badge>;
    case "requires_external_audit":
      return <Badge tone="info">Requires external audit</Badge>;
  }
}

export default function CompliancePage() {
  const [eventCount, setEventCount] = useState<number | null>(null);
  const [flaggedCount, setFlaggedCount] = useState<number | null>(null);

  const { adminKey, adminHeaders } = useAdminKey();

  useEffect(() => {
    // /api/events requires the admin key. Without it the live counts stay
    // blank (null) rather than showing a misleading 0.
    fetch("/api/events", { headers: adminHeaders })
      .then(async (r) => {
        if (!r.ok) return;
        const data = await r.json();
        setEventCount(data.stats?.totalRequests ?? 0);
        setFlaggedCount(data.stats?.flaggedCount ?? 0);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminKey]);

  return (
    <div className="max-w-5xl mx-auto px-6 py-10">
      <h1 className="text-ink text-lg font-medium mb-1">Compliance control mapping</h1>
      <p className="text-ink-dim text-sm mb-6 max-w-2xl">
        Every control below maps to a specific file in this codebase, with an honest status — not a marketing
        badge. Source: <code className="font-mono text-xs bg-elevated px-1.5 py-0.5 rounded">lib/complianceControls.ts</code>.
      </p>

      <div className="border border-warn/30 bg-warn/10 rounded-lg p-4 mb-10">
        <p className="text-warn text-sm font-medium mb-1">Not legal advice, not certification</p>
        <p className="text-ink-dim text-sm">
          This page documents technical control <em>support</em> — what the code actually does, mapped to real
          framework language. It is not compliance or legal advice, and it does not constitute certification.
          SOC 2 Type II and ISO 42001 both require an accredited third-party auditor reviewing evidence over
          months; no software can self-certify either one. Have this reviewed by qualified compliance counsel or
          an auditor before showing it to a customer or regulator.
        </p>
      </div>

      {eventCount !== null && (
        <div className="border border-line rounded-lg bg-surface p-4 mb-10 flex gap-8">
          <div>
            <p className="font-mono text-xs text-ink-faint uppercase tracking-wide">Live evidence — logged events</p>
            <p className="font-mono text-2xl text-signal">{eventCount}</p>
          </div>
          <div>
            <p className="font-mono text-xs text-ink-faint uppercase tracking-wide">Events with flags recorded</p>
            <p className="font-mono text-2xl text-risk">{flaggedCount}</p>
          </div>
          <p className="text-ink-faint text-xs self-center max-w-xs">
            These numbers come from your actual local event store, not a fixture — they're the kind of evidence an
            auditor would ask an automated system to produce continuously rather than compile by hand.
          </p>
        </div>
      )}

      <div className="space-y-10">
        {FRAMEWORKS.map((fw) => {
          const controls = controlsForFramework(fw);
          const coverage = computeCoverage(fw);
          return (
            <div key={fw}>
              <div className="flex items-center justify-between mb-1">
                <h2 className="text-ink text-base font-medium font-mono">{FRAMEWORK_LABELS[fw]}</h2>
                <div className="flex items-center gap-3 text-xs font-mono text-ink-faint">
                  <span>
                    {coverage.implemented} implemented · {coverage.partial} partial · {coverage.gap} gap
                    {coverage.externalOnly > 0 ? ` · ${coverage.externalOnly} external-only` : ""}
                  </span>
                  <span className="text-ink">{coverage.coveragePercent}% self-assessed coverage</span>
                </div>
              </div>
              <div className="border border-line rounded-lg bg-surface divide-y divide-line overflow-hidden">
                {controls.map((c) => (
                  <div key={c.id} className="p-4">
                    <div className="flex items-start justify-between gap-3 mb-1.5">
                      <div>
                        <span className="font-mono text-xs text-ink-faint">{c.controlRef}</span>
                        <p className="text-ink text-sm font-medium">{c.title}</p>
                      </div>
                      {statusBadge(c.status)}
                    </div>
                    {c.requirement !== "—" && <p className="text-ink-dim text-xs mb-2">{c.requirement}</p>}
                    {c.satisfiedBy !== "—" && (
                      <p className="text-signal text-xs font-mono mb-1">satisfied by: {c.satisfiedBy}</p>
                    )}
                    <p className="text-ink-faint text-xs">{c.notes}</p>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-ink-faint text-xs mt-10">
        {COMPLIANCE_CONTROLS.length} controls mapped across {FRAMEWORKS.length} frameworks. This is an
        illustrative, non-exhaustive subset chosen to demonstrate the mapping pattern — a real compliance program
        would map every applicable control, not a curated sample.
      </p>
    </div>
  );
}
