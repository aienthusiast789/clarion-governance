"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import type { PolicyRecord, PolicyRuleRecord } from "@/lib/types";

interface Stats {
  totalRequests: number;
  totalCost: number;
  flaggedCount: number;
  actionFlaggedCount: number;
  blockedSpawnCount: number;
  clarityTriggered: number;
}
interface AuditEntry {
  seq: number;
  ts: string;
  actorId: string;
  actorRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
}
interface Verification {
  ok: boolean;
  checked: number;
  brokenAtSeq?: number;
}
type PolicyWithRules = PolicyRecord & { rules?: PolicyRuleRecord[] };

function describeRule(r: PolicyRuleRecord): string {
  const cond = r.conditions
    .map((c) => `${c.field} ${c.op} ${Array.isArray(c.value) ? c.value.join("/") : String(c.value)}`)
    .join(" AND ");
  return `If ${cond} → ${r.decision}`;
}

/**
 * A one-page, printable summary for someone who will never open the app.
 * "Save as PDF" is the browser's own print dialog, so the file is exactly
 * what is on screen. Built from live data each time it is opened.
 */
export default function ReportPage() {
  const { user, allows, loading: authLoading } = useAuth();
  const [stats, setStats] = useState<Stats | null>(null);
  const [policies, setPolicies] = useState<PolicyWithRules[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [verification, setVerification] = useState<Verification | null>(null);
  const [pending, setPending] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [generated] = useState(() => new Date());

  useEffect(() => {
    if (authLoading || !allows("audit:read")) return;
    (async () => {
      try {
        const [ev, pol, au, pc] = await Promise.all([
          fetch("/api/events").then((r) => r.json()),
          fetch("/api/policies").then((r) => r.json()),
          fetch("/api/audit-log?verify=1&limit=15").then((r) => r.json()),
          fetch("/api/approvals/count").then((r) => r.json()),
        ]);
        setStats(ev.stats ?? null);
        setPolicies((pol.policies ?? []).filter((p: PolicyRecord) => p.status === "active"));
        setAudit(au.entries ?? []);
        setVerification(au.verification ?? null);
        setPending(pc.count ?? 0);
      } catch {
        setError("Could not load report data.");
      }
    })();
  }, [authLoading, allows]);

  if (!authLoading && !allows("audit:read")) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-10">
        <div className="border border-line rounded-lg bg-surface p-6 text-center">
          <p className="text-ink text-sm font-medium mb-1">Admins and auditors only</p>
          <p className="text-ink-dim text-sm">Your role can&apos;t generate the governance report.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-6 py-10 print:px-0 print:py-0">
      <div className="flex items-center justify-between mb-6 print:hidden">
        <p className="text-ink-dim text-sm">Use your browser&apos;s print dialog and choose &quot;Save as PDF&quot;.</p>
        <button
          type="button"
          onClick={() => window.print()}
          className="bg-signal hover:bg-signal-bright text-[#1A1305] font-medium rounded px-4 py-2 text-sm transition-colors"
        >
          Print / Save as PDF
        </button>
      </div>

      {error && <p role="alert" className="text-risk text-sm mb-4">{error}</p>}

      <article className="bg-white text-neutral-900 rounded-lg p-10 print:p-0 print:rounded-none">
        <header className="border-b border-neutral-300 pb-4 mb-6">
          <h1 className="text-2xl font-semibold">AI Governance Report</h1>
          <p className="text-sm text-neutral-600">
            Generated {generated.toLocaleString()}
            {user ? ` by ${user.name} (${user.role})` : ""}
            {user?.clientId ? ` · Organization: ${user.clientId}` : ""}
          </p>
        </header>

        <section className="mb-8">
          <h2 className="text-lg font-semibold mb-2">1. Summary</h2>
          {stats ? (
            <table className="w-full text-sm">
              <tbody>
                {[
                  ["AI requests governed", stats.totalRequests.toLocaleString()],
                  ["Total spend", `$${stats.totalCost.toFixed(2)}`],
                  ["Requests containing sensitive data", String(stats.flaggedCount)],
                  ["Risky actions flagged (deletes, force-pushes, drops)", String(stats.actionFlaggedCount)],
                  ["Runaway agent spawns stopped", String(stats.blockedSpawnCount)],
                  ["Ambiguous requests stopped before spending", String(stats.clarityTriggered)],
                  ["Actions awaiting human approval now", String(pending)],
                ].map(([k, v]) => (
                  <tr key={k} className="border-b border-neutral-200">
                    <td className="py-1.5 pr-4">{k}</td>
                    <td className="py-1.5 text-right font-mono">{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-neutral-500">Loading…</p>
          )}
        </section>

        <section className="mb-8">
          <h2 className="text-lg font-semibold mb-2">2. Policies in force</h2>
          {policies.length === 0 ? (
            <p className="text-sm text-neutral-500">No active policies.</p>
          ) : (
            <ul className="space-y-3 text-sm">
              {policies.map((p) => (
                <li key={p.id} className="break-inside-avoid">
                  <p className="font-medium">
                    {p.name} <span className="text-neutral-500 font-normal">(v{p.version}, scope: {p.scope})</span>
                  </p>
                  {(p.rules ?? []).map((r) => (
                    <p key={r.ruleId} className="text-neutral-700 font-mono text-xs">
                      {describeRule(r)}: {r.reason}
                    </p>
                  ))}
                  <p className="text-neutral-500 text-xs">
                    Created {new Date(p.createdAt).toLocaleDateString()}
                    {p.createdBy ? ` by ${p.createdBy}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="mb-8">
          <h2 className="text-lg font-semibold mb-2">3. Audit trail integrity</h2>
          {verification ? (
            <p className={`text-sm font-medium ${verification.ok ? "text-green-700" : "text-red-700"}`}>
              {verification.ok
                ? `✓ Intact: all ${verification.checked} entries verified. No entry has been edited, removed or reordered.`
                : `✗ Tampering detected at entry #${verification.brokenAtSeq}.`}
            </p>
          ) : (
            <p className="text-sm text-neutral-500">Loading…</p>
          )}
          <p className="text-xs text-neutral-600 mt-1">
            Every change to governance (sign-ins, approvals, policy and user changes) is recorded with who did it and
            chained to the entry before it.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold mb-2">4. Most recent administrative activity</h2>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left border-b border-neutral-400">
                <th className="py-1 pr-2">#</th>
                <th className="py-1 pr-2">Time</th>
                <th className="py-1 pr-2">Who</th>
                <th className="py-1 pr-2">Action</th>
                <th className="py-1">Target</th>
              </tr>
            </thead>
            <tbody>
              {audit.map((e) => (
                <tr key={e.seq} className="border-b border-neutral-200 break-inside-avoid">
                  <td className="py-1 pr-2 font-mono">{e.seq}</td>
                  <td className="py-1 pr-2 whitespace-nowrap">{new Date(e.ts).toLocaleString()}</td>
                  <td className="py-1 pr-2">
                    {e.actorId}
                    {e.actorRole && e.actorRole !== e.actorId ? ` (${e.actorRole})` : ""}
                  </td>
                  <td className="py-1 pr-2 font-mono">{e.action}</td>
                  <td className="py-1 font-mono">{e.targetType ? `${e.targetType}:${(e.targetId ?? "").slice(0, 10)}` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </article>
    </div>
  );
}
