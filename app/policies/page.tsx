"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/Badge";
import { PolicyRecord, ConditionOperator, GovernanceDecision } from "@/lib/types";
import { useAdminKey } from "@/lib/useAdminKey";
import { AdminKeyInput } from "@/components/AdminKeyInput";

const OPERATORS: ConditionOperator[] = ["eq", "neq", "gt", "gte", "lt", "lte"];
const DECISIONS: GovernanceDecision[] = ["ALLOW", "BLOCK", "APPROVAL"];

export default function PoliciesPage() {
  const [policies, setPolicies] = useState<PolicyRecord[]>([]);
  const { adminKey, setAdminKey, adminHeaders } = useAdminKey();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Create-policy form state — a single condition/rule, matching the
  // spec's own worked example (requestedCost > threshold -> APPROVAL).
  // Multi-rule policy creation is possible via the API directly; this
  // minimal UI covers the single most common case.
  const [policyId, setPolicyId] = useState("");
  const [name, setName] = useState("");
  const [scope, setScope] = useState("global");
  const [defaultDeny, setDefaultDeny] = useState(false);
  const [field, setField] = useState("requestedCost");
  const [op, setOp] = useState<ConditionOperator>("gt");
  const [value, setValue] = useState("1.0");
  const [decision, setDecision] = useState<GovernanceDecision>("APPROVAL");
  const [reason, setReason] = useState("");

  // Dry-run tester state
  const [dryRunAgentId, setDryRunAgentId] = useState("test-agent");
  const [dryRunCost, setDryRunCost] = useState("5.0");
  const [dryRunResult, setDryRunResult] = useState<{ decision: string; reason: string; policyId: string | null } | null>(null);

  async function loadPolicies() {
    setLoading(true);
    try {
      const res = await fetch("/api/policies", { headers: adminHeaders });
      const data = await res.json();
      if (res.ok) setPolicies(data.policies);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPolicies();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminKey]);

  async function createPolicy() {
    setError(null);
    const numericValue = Number(value);
    const res = await fetch("/api/policies", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...adminHeaders },
      body: JSON.stringify({
        policyId,
        name,
        scope,
        defaultDeny,
        rules: [{ conditions: [{ field, op, value: isNaN(numericValue) ? value : numericValue }], decision, reason }],
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Failed to create policy");
      return;
    }
    setPolicyId("");
    setName("");
    setReason("");
    loadPolicies();
  }

  async function runDryRun() {
    const res = await fetch("/api/policies/dry-run", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...adminHeaders },
      body: JSON.stringify({ agentId: dryRunAgentId, requestedCost: Number(dryRunCost) }),
    });
    const data = await res.json();
    setDryRunResult(data.result);
  }

  function decisionTone(d: string): "safe" | "risk" | "warn" {
    if (d === "ALLOW") return "safe";
    if (d === "BLOCK") return "risk";
    return "warn";
  }

  return (
    <div className="max-w-5xl mx-auto px-6 py-10">
      <h1 className="text-ink text-lg font-medium mb-1">Policies</h1>
      <p className="text-ink-dim text-sm mb-8 max-w-2xl">
        Deterministic ALLOW/BLOCK/APPROVAL rules, evaluated the same way by the Gateway, Pre-flight, and MCP — one
        decision engine, not three. Every policy is versioned; editing creates a new version rather than changing
        history. Source: <code className="font-mono text-xs bg-elevated px-1.5 py-0.5 rounded">lib/policyEngine.ts</code>.
      </p>

      <div className="border border-warn/30 bg-warn/10 rounded-lg p-4 mb-8">
        <p className="text-warn text-sm font-medium mb-1">This page has no access control by default</p>
        <p className="text-ink-dim text-sm">
          Same as <code className="font-mono text-xs bg-elevated px-1.5 py-0.5 rounded">/settings/keys</code> — set{" "}
          <code className="font-mono text-xs bg-elevated px-1.5 py-0.5 rounded">ADMIN_KEY</code> before deploying
          this anywhere reachable by anyone but you.
        </p>
      </div>

      <AdminKeyInput adminKey={adminKey} setAdminKey={setAdminKey} />

      <div className="border border-line rounded-lg bg-surface p-5 mb-8">
        <p className="text-ink text-sm font-medium mb-3">Create a policy (single rule)</p>
        <div className="grid grid-cols-2 gap-3 mb-3">
          <input value={policyId} onChange={(e) => setPolicyId(e.target.value)} placeholder="policy-id (slug)" className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink" />
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Display name" className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink" />
          <input value={scope} onChange={(e) => setScope(e.target.value)} placeholder="scope (global, production, ...)" className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink" />
          <label className="flex items-center gap-2 text-sm text-ink-dim">
            <input type="checkbox" checked={defaultDeny} onChange={(e) => setDefaultDeny(e.target.checked)} />
            Default-deny (protected scope)
          </label>
        </div>
        <p className="text-xs font-mono text-ink-faint uppercase tracking-wide mb-2">Rule condition</p>
        <div className="grid grid-cols-4 gap-3 mb-3">
          <input value={field} onChange={(e) => setField(e.target.value)} placeholder="field (e.g. requestedCost)" className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink font-mono" />
          <select value={op} onChange={(e) => setOp(e.target.value as ConditionOperator)} className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink">
            {OPERATORS.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
          <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="value" className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink font-mono" />
          <select value={decision} onChange={(e) => setDecision(e.target.value as GovernanceDecision)} className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink">
            {DECISIONS.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </div>
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason shown in the audit trail" className="w-full bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink mb-3" />
        {error && <p className="text-risk text-xs mb-2">{error}</p>}
        <button
          onClick={createPolicy}
          disabled={!policyId || !name || !reason}
          className="bg-signal hover:bg-signal-dim disabled:opacity-40 text-[#1A1305] text-sm font-semibold rounded px-4 py-2 transition-colors"
        >
          Create policy
        </button>
      </div>

      <div className="border border-line rounded-lg bg-surface p-5 mb-8">
        <p className="text-ink text-sm font-medium mb-3">Dry-run tester — no side effects, nothing is actually enforced</p>
        <div className="flex gap-3 mb-3">
          <input value={dryRunAgentId} onChange={(e) => setDryRunAgentId(e.target.value)} placeholder="agentId" className="flex-1 bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink font-mono" />
          <input value={dryRunCost} onChange={(e) => setDryRunCost(e.target.value)} placeholder="requestedCost" className="w-32 bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink font-mono" />
          <button onClick={runDryRun} className="text-xs font-mono border border-line-strong text-ink-dim hover:text-ink rounded px-4 py-2">
            Run
          </button>
        </div>
        {dryRunResult && (
          <div className="flex items-center gap-2 text-sm">
            <Badge tone={decisionTone(dryRunResult.decision)}>{dryRunResult.decision}</Badge>
            <span className="text-ink-dim">{dryRunResult.reason}</span>
          </div>
        )}
      </div>

      <div className="border border-line rounded-lg bg-surface overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-ink-faint text-xs font-mono uppercase tracking-wide">
              <th className="text-left px-5 py-2 font-medium">Policy ID</th>
              <th className="text-left px-5 py-2 font-medium">Name</th>
              <th className="text-left px-5 py-2 font-medium">Scope</th>
              <th className="text-left px-5 py-2 font-medium">Version</th>
              <th className="text-left px-5 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={5} className="px-5 py-6 text-center text-ink-faint text-sm">Loading…</td></tr>
            ) : policies.length === 0 ? (
              <tr><td colSpan={5} className="px-5 py-6 text-center text-ink-faint text-sm">No policies yet — create one above.</td></tr>
            ) : (
              policies.map((p) => (
                <tr key={p.id} className="border-b border-line last:border-0">
                  <td className="px-5 py-2.5 text-ink font-mono text-xs">{p.policyId}</td>
                  <td className="px-5 py-2.5 text-ink-dim text-xs">{p.name}</td>
                  <td className="px-5 py-2.5 text-ink-dim font-mono text-xs">{p.scope}</td>
                  <td className="px-5 py-2.5 text-ink-dim font-mono text-xs">v{p.version}</td>
                  <td className="px-5 py-2.5">
                    <Badge tone={p.status === "active" ? "safe" : "info"}>{p.status}</Badge>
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
