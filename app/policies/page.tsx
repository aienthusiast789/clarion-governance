"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/Badge";
import { PolicyRecord, ConditionOperator, GovernanceDecision } from "@/lib/types";
import { useAdminKey } from "@/lib/useAdminKey";
import { AdminKeyInput } from "@/components/AdminKeyInput";
import { useAuth } from "@/components/AuthProvider";

const OPERATORS: ConditionOperator[] = ["eq", "neq", "gt", "gte", "lt", "lte"];
const DECISIONS: GovernanceDecision[] = ["ALLOW", "BLOCK", "APPROVAL"];

interface PolicyTemplate {
  title: string;
  plain: string;
  policyId: string;
  name: string;
  decision: GovernanceDecision;
  reason: string;
  conditions: { field: string; op: ConditionOperator; value: string }[];
}

// Plain-English starting points. Clicking one fills the form below so the
// admin can read, adjust and then create it, never a silent change.
const TEMPLATES: PolicyTemplate[] = [
  {
    title: "Require approval for deletes",
    plain: "If an agent tries to delete anything, a person must sign off first.",
    policyId: "destructive-needs-signoff",
    name: "Destructive actions need human sign-off",
    decision: "APPROVAL",
    reason: "Deletes are irreversible: a named approver must sign off first",
    conditions: [{ field: "toolActionClass", op: "eq", value: "DELETE" }],
  },
  {
    title: "Block sensitive data in outbound messages",
    plain: "If an agent sends something outside the company and it contains card numbers, SSNs or keys, stop it.",
    policyId: "no-sensitive-data-outbound",
    name: "No sensitive data in outbound messages",
    decision: "BLOCK",
    reason: "Outbound message contains sensitive data",
    conditions: [
      { field: "toolActionClass", op: "eq", value: "SEND_EXTERNAL" },
      { field: "dlpFlagCount", op: "gt", value: "0" },
    ],
  },
  {
    title: "Review every external send",
    plain: "Anything an agent sends outside the company is held for review.",
    policyId: "external-send-review",
    name: "External sends need review",
    decision: "APPROVAL",
    reason: "Anything sent outside the company is reviewed first",
    conditions: [{ field: "toolActionClass", op: "eq", value: "SEND_EXTERNAL" }],
  },
  {
    title: "Approval for expensive requests",
    plain: "If a single request would cost more than $1, a person must approve it.",
    policyId: "cost-guardrail",
    name: "Cost guardrail",
    decision: "APPROVAL",
    reason: "Request exceeds the per-request cost limit",
    conditions: [{ field: "requestedCost", op: "gt", value: "1" }],
  },
  {
    title: "Block suspended agents",
    plain: "An agent that has been suspended can't do anything.",
    policyId: "suspended-agents-blocked",
    name: "Suspended agents are blocked",
    decision: "BLOCK",
    reason: "Agent is suspended",
    conditions: [{ field: "agentStatus", op: "eq", value: "suspended" }],
  },
];

export default function PoliciesPage() {
  const [policies, setPolicies] = useState<PolicyRecord[]>([]);
  const { adminKey, setAdminKey, adminHeaders } = useAdminKey();
  const { user, allows } = useAuth();
  const canWrite = allows("policies:write");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Create-policy form state. Conditions is now a real array — the
  // backend has supported multi-condition (AND) rules since Phase 2, but
  // this form only ever exposed one row. Closing that gap: several
  // genuinely meaningful policies (e.g. "sensitive data AND leaving
  // externally") need two conditions together, not one.
  const [policyId, setPolicyId] = useState("");
  const [name, setName] = useState("");
  const [scope, setScope] = useState("global");
  const [defaultDeny, setDefaultDeny] = useState(false);
  const [conditions, setConditions] = useState([{ field: "requestedCost", op: "gt" as ConditionOperator, value: "1.0" }]);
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

  function applyTemplate(t: PolicyTemplate) {
    setPolicyId(t.policyId);
    setName(t.name);
    setReason(t.reason);
    setDecision(t.decision);
    setScope("global");
    setDefaultDeny(false);
    setConditions(t.conditions.map((c) => ({ ...c })));
    setError(null);
    document.getElementById("policy-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function updateCondition(index: number, patch: Partial<{ field: string; op: ConditionOperator; value: string }>) {
    setConditions((prev) => prev.map((c, i) => (i === index ? { ...c, ...patch } : c)));
  }

  function addCondition() {
    setConditions((prev) => [...prev, { field: "", op: "eq" as ConditionOperator, value: "" }]);
  }

  function removeCondition(index: number) {
    setConditions((prev) => prev.filter((_, i) => i !== index));
  }

  async function createPolicy() {
    setError(null);
    const parsedConditions = conditions.map((c) => {
      const numericValue = Number(c.value);
      return { field: c.field, op: c.op, value: isNaN(numericValue) || c.value.trim() === "" ? c.value : numericValue };
    });
    const res = await fetch("/api/policies", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...adminHeaders },
      body: JSON.stringify({
        policyId,
        name,
        scope,
        defaultDeny,
        rules: [{ conditions: parsedConditions, decision, reason }],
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
    setConditions([{ field: "requestedCost", op: "gt" as ConditionOperator, value: "1.0" }]);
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

      {!user && (
        <div className="border border-warn/30 bg-warn/10 rounded-lg p-4 mb-8">
          <p className="text-warn text-sm font-medium mb-1">Not signed in</p>
          <p className="text-ink-dim text-sm">Sign in to manage policies as a named person. Without a login this page falls back to the shared admin key.</p>
        </div>
      )}
      {user && !canWrite && (
        <div className="border border-info/30 bg-info/10 rounded-lg p-4 mb-8">
          <p className="text-info text-sm font-medium mb-1">Read-only for your role</p>
          <p className="text-ink-dim text-sm">Only administrators can create or change policies. You can see what is in force and test it with the dry-run below.</p>
        </div>
      )}

      <AdminKeyInput adminKey={adminKey} setAdminKey={setAdminKey} />

      {canWrite && (
        <div className="mb-8">
          <p className="text-ink text-sm font-medium mb-1">Start from a template</p>
          <p className="text-ink-dim text-sm mb-3">Pick one to fill in the form below. You review it before anything is created.</p>
          <div className="grid sm:grid-cols-2 gap-3">
            {TEMPLATES.map((t) => (
              <button
                key={t.policyId}
                type="button"
                onClick={() => applyTemplate(t)}
                className="text-left border border-line rounded-lg bg-surface hover:border-signal-dim p-4 transition-colors"
              >
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-ink text-sm font-medium">{t.title}</span>
                  <Badge tone={t.decision === "BLOCK" ? "risk" : "warn"}>{t.decision}</Badge>
                </div>
                <p className="text-ink-dim text-xs">{t.plain}</p>
              </button>
            ))}
          </div>
        </div>
      )}

      {canWrite && (
      <div id="policy-form" className="border border-line rounded-lg bg-surface p-5 mb-8">
        <p className="text-ink text-sm font-medium mb-3">Create a policy (single rule, one or more AND conditions)</p>
        <div className="grid grid-cols-2 gap-3 mb-3">
          <input value={policyId} onChange={(e) => setPolicyId(e.target.value)} placeholder="policy-id (slug)" className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink" />
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Display name" className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink" />
          <input value={scope} onChange={(e) => setScope(e.target.value)} placeholder="scope (global, production, ...)" className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink" />
          <label className="flex items-center gap-2 text-sm text-ink-dim">
            <input type="checkbox" checked={defaultDeny} onChange={(e) => setDefaultDeny(e.target.checked)} />
            Default-deny (protected scope)
          </label>
        </div>
        <div className="flex items-center justify-between mb-2">
          <p className="text-xs font-mono text-ink-faint uppercase tracking-wide">Rule conditions (ALL must match — AND)</p>
          <button onClick={addCondition} className="text-[11px] text-signal hover:underline font-mono">
            + add condition
          </button>
        </div>
        {conditions.map((c, i) => (
          <div key={i} className="grid grid-cols-[1fr_120px_1fr_auto] gap-3 mb-2 items-center">
            <input
              value={c.field}
              onChange={(e) => updateCondition(i, { field: e.target.value })}
              placeholder="field (e.g. requestedCost)"
              className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink font-mono"
            />
            <select
              value={c.op}
              onChange={(e) => updateCondition(i, { op: e.target.value as ConditionOperator })}
              className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink"
            >
              {OPERATORS.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
            <input
              value={c.value}
              onChange={(e) => updateCondition(i, { value: e.target.value })}
              placeholder="value"
              className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink font-mono"
            />
            <button
              onClick={() => removeCondition(i)}
              disabled={conditions.length === 1}
              className="text-risk hover:underline text-xs font-mono disabled:opacity-30 disabled:cursor-not-allowed px-2"
              title={conditions.length === 1 ? "A rule needs at least one condition" : "Remove this condition"}
            >
              remove
            </button>
          </div>
        ))}
        <div className="grid grid-cols-2 gap-3 mb-3 mt-1">
          <select value={decision} onChange={(e) => setDecision(e.target.value as GovernanceDecision)} className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink">
            {DECISIONS.map((d) => <option key={d} value={d}>Decision: {d}</option>)}
          </select>
        </div>
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason shown in the audit trail" className="w-full bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink mb-3" />
        {error && <p className="text-risk text-xs mb-2">{error}</p>}
        <button
          onClick={createPolicy}
          disabled={!policyId || !name || !reason || conditions.some((c) => !c.field || c.value.trim() === "")}
          className="bg-signal hover:bg-signal-dim disabled:opacity-40 text-[#1A1305] text-sm font-semibold rounded px-4 py-2 transition-colors"
        >
          Create policy
        </button>
      </div>
      )}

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
