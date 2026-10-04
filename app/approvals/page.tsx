"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/Badge";
import { ApprovalRecord, HeldResponseRecord } from "@/lib/types";
import { useAdminKey } from "@/lib/useAdminKey";
import { AdminKeyInput } from "@/components/AdminKeyInput";
import { useAuth } from "@/components/AuthProvider";
import { ApprovalDetail } from "@/components/ApprovalDetail";

export default function ApprovalsPage() {
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [heldResponses, setHeldResponses] = useState<HeldResponseRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [decidedBy, setDecidedBy] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<{ approvalId: string; text: string } | null>(null);
  const [needsAdmin, setNeedsAdmin] = useState(false);
  const { adminKey, setAdminKey, adminHeaders } = useAdminKey();
  const { user, allows } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const canDecide = allows("approvals:decide");
  // Signed-in users are identified by their session; the free-text name is only for the legacy admin-key mode.
  const identified = Boolean(user);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/approvals", { headers: adminHeaders });
      if (res.status === 401 || res.status === 403) {
        setNeedsAdmin(true);
        return;
      }
      setNeedsAdmin(false);
      const data = await res.json();
      if (res.ok) setApprovals(data.approvals);

      const heldRes = await fetch("/api/held-responses", { headers: adminHeaders });
      if (heldRes.ok) {
        const heldData = await heldRes.json();
        setHeldResponses(heldData.heldResponses);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // Re-fetch once the admin key becomes available or changes — this is
    // exactly the mechanism that lets a legitimate admin actually get past
    // the "Admin access required" message this page already showed for
    // anyone without one, rather than that message being a permanent dead end.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminKey]);

  async function decide(approvalId: string, decision: "approved" | "rejected") {
    if (!identified && !decidedBy.trim()) {
      setError("Enter your name/identity first — approvals must be traceable to a specific human.");
      return;
    }
    setBusyId(approvalId);
    setError(null);
    try {
      const res = await fetch(`/api/approvals/${approvalId}/decide`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...adminHeaders },
        body: JSON.stringify({ decision, decidedBy }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? `Request failed (${res.status})`);
        await load();
        return;
      }
      if (decision === "approved") {
        const summary = data.executionResult?.event
          ? `Executed — cost $${data.executionResult.event.costUsd?.toFixed(6)}`
          : data.executionResult?.decision
          ? `Executed — ${data.executionResult.decision}`
          : JSON.stringify(data.executionResult ?? data);
        setLastResult({ approvalId, text: summary });
      } else {
        setLastResult({ approvalId, text: "Rejected" });
      }
      await load();
    } finally {
      setBusyId(null);
    }
  }

  async function decideHeldResponse(id: string, decision: "released" | "rejected") {
    if (!identified && !decidedBy.trim()) {
      setError("Enter your name/identity first — this decision must be traceable to a specific human.");
      return;
    }
    setBusyId(id);
    setError(null);
    try {
      const res = await fetch(`/api/held-responses/${id}/decide`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...adminHeaders },
        body: JSON.stringify({ decision, decidedBy }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? `Request failed (${res.status})`);
        await load();
        return;
      }
      setLastResult({ approvalId: id, text: decision === "released" ? "Response released to the original caller" : "Response permanently withheld" });
      await load();
    } finally {
      setBusyId(null);
    }
  }

  function timeRemaining(expiresAt: string): string {
    const ms = new Date(expiresAt).getTime() - Date.now();
    if (ms <= 0) return "expired";
    const hours = Math.floor(ms / 3_600_000);
    const minutes = Math.floor((ms % 3_600_000) / 60_000);
    return `${hours}h ${minutes}m left`;
  }

  return (
    <div className="max-w-5xl mx-auto px-6 py-10">
      <h1 className="text-ink text-lg font-medium mb-1">Pending approvals</h1>
      <p className="text-ink-dim text-sm mb-6 max-w-2xl">
        Actions a policy flagged as requiring human sign-off before proceeding. Approving actually resumes and
        executes the exact original request — nothing is reconstructed. Rejecting just logs the decision; nothing
        runs. Both require your identity, per the spec&apos;s own rule that approvals must be traceable to a
        specific human. Source: <code className="font-mono text-xs bg-elevated px-1.5 py-0.5 rounded">lib/approvals.ts</code>.
      </p>

      {!identified && (
        <div className="border border-warn/30 bg-warn/10 rounded-lg p-4 mb-6">
          <p className="text-warn text-sm font-medium mb-1">Not signed in</p>
          <p className="text-ink-dim text-sm">Sign in to decide as a named person. Without a login this page falls back to the shared admin key.</p>
        </div>
      )}
      {identified && !canDecide && (
        <div className="border border-info/30 bg-info/10 rounded-lg p-4 mb-6">
          <p className="text-info text-sm font-medium mb-1">Read-only for your role</p>
          <p className="text-ink-dim text-sm">
            Only the Approver role can approve or reject. This is deliberate separation of duties: the people who
            configure policies can&apos;t also sign off on what those policies flag.
          </p>
        </div>
      )}
      {error && (
        <div role="alert" className="border border-risk/30 bg-risk/10 rounded-lg p-4 mb-6">
          <p className="text-risk text-sm">{error}</p>
        </div>
      )}

      <AdminKeyInput adminKey={adminKey} setAdminKey={setAdminKey} />

      {needsAdmin ? (
        <div className="border border-line rounded-lg bg-surface p-6 text-center">
          <p className="text-ink text-sm font-medium mb-1">
            {identified ? "Your role can't view approvals" : "Access required"}
          </p>
          <p className="text-ink-dim text-sm">
            {identified
              ? "Ask an administrator if you need access to the approval queue."
              : "Sign in, or enter the admin key configured for this deployment above."}
          </p>
        </div>
      ) : (
        <>
          {identified && !canDecide ? null : identified ? (
            <p className="text-ink-dim text-sm mb-6">
              Deciding as <span className="text-ink font-medium">{user!.name}</span>{" "}
              <span className="text-ink-faint font-mono text-xs">({user!.email})</span> — recorded in the audit log.
            </p>
          ) : (
            <div className="mb-6">
              <label className="block text-xs font-mono text-ink-faint uppercase tracking-wide mb-1">Deciding as</label>
              <input
                value={decidedBy}
                onChange={(e) => setDecidedBy(e.target.value)}
                placeholder="Your name or identity"
                className="w-72 bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink"
              />
            </div>
          )}

      {lastResult && (
        <div className="border border-safe/30 bg-safe/10 rounded-lg p-4 mb-6">
          <p className="text-safe text-sm font-medium">{lastResult.text}</p>
        </div>
      )}

      {loading ? (
        <p className="text-ink-faint text-sm">Loading…</p>
      ) : approvals.length === 0 ? (
        <p className="text-ink-faint text-sm">No pending approvals right now.</p>
      ) : (
        <div className="space-y-3">
          {approvals.map((a) => (
            <div key={a.approvalId} className="border border-line rounded-lg bg-surface p-5">
              <div className="flex items-start justify-between mb-3">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <Badge tone="warn">APPROVAL</Badge>
                    <span className="text-ink font-mono text-sm">{a.agentId}</span>
                    <span className="text-ink-faint text-xs font-mono">{a.actionType}</span>
                  </div>
                  <p className="text-ink-dim text-sm">{a.reason}</p>
                  {a.requestedBy && (
                    <p className="text-ink-faint text-xs font-mono mt-1">requested by: {a.requestedBy}</p>
                  )}
                </div>
                <span className="text-ink-faint text-xs font-mono whitespace-nowrap">{timeRemaining(a.expiresAt)}</span>
              </div>
              <ApprovalDetail approval={a} />
              <div className="flex gap-2">
                <button
                  onClick={() => decide(a.approvalId, "approved")}
                  disabled={busyId === a.approvalId || (identified && !canDecide)}
                  className="bg-safe/20 hover:bg-safe/30 disabled:opacity-40 text-safe text-sm font-medium rounded px-4 py-1.5 transition-colors"
                >
                  {busyId === a.approvalId ? "Working…" : "Approve & run"}
                </button>
                <button
                  onClick={() => decide(a.approvalId, "rejected")}
                  disabled={busyId === a.approvalId || (identified && !canDecide)}
                  className="bg-risk/20 hover:bg-risk/30 disabled:opacity-40 text-risk text-sm font-medium rounded px-4 py-1.5 transition-colors"
                >
                  Reject
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <h2 className="text-ink text-base font-medium mt-10 mb-1">Held responses — destructive-action review</h2>
      <p className="text-ink-dim text-sm mb-6 max-w-2xl">
        The model already generated these responses, and the cost was already spent — a policy just flagged the
        generated text itself as describing a destructive action (a delete, a force-push, a mass send) before
        handing it back to the caller. Releasing hands over the exact response that already exists; nothing is
        re-run. Gateway only — Pre-flight and MCP never let Clarion see the generated response at all, so this
        review can&apos;t exist for those integrations. Source:{" "}
        <code className="font-mono text-xs bg-elevated px-1.5 py-0.5 rounded">lib/heldResponses.ts</code>.
      </p>

      {heldResponses.length === 0 ? (
        <p className="text-ink-faint text-sm">No responses currently held for review.</p>
      ) : (
        <div className="space-y-3">
          {heldResponses.map((h) => (
            <div key={h.id} className="border border-line rounded-lg bg-surface p-5">
              <div className="flex items-start justify-between mb-3">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <Badge tone="warn">HELD</Badge>
                    <span className="text-ink font-mono text-sm">{h.agentId}</span>
                    <span className="text-ink-faint text-xs font-mono">cost already spent: ${h.costUsd.toFixed(6)}</span>
                  </div>
                  <p className="text-ink-dim text-sm mb-1">{h.reason}</p>
                  {h.requestedBy && (
                    <p className="text-ink-faint text-xs font-mono mb-1">requested by: {h.requestedBy}</p>
                  )}
                  <p className="text-ink-faint text-xs font-mono">
                    flagged: {h.actionFlags.map((f) => f.category).join(", ")}
                  </p>
                </div>
                <span className="text-ink-faint text-xs font-mono whitespace-nowrap">{timeRemaining(h.expiresAt)}</span>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => decideHeldResponse(h.id, "released")}
                  disabled={busyId === h.id || (identified && !canDecide)}
                  className="bg-safe/20 hover:bg-safe/30 disabled:opacity-40 text-safe text-sm font-medium rounded px-4 py-1.5 transition-colors"
                >
                  {busyId === h.id ? "Working…" : "Release to caller"}
                </button>
                <button
                  onClick={() => decideHeldResponse(h.id, "rejected")}
                  disabled={busyId === h.id || (identified && !canDecide)}
                  className="bg-risk/20 hover:bg-risk/30 disabled:opacity-40 text-risk text-sm font-medium rounded px-4 py-1.5 transition-colors"
                >
                  Withhold permanently
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
        </>
      )}
    </div>
  );
}
