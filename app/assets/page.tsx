"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/Badge";
import { useAuth } from "@/components/AuthProvider";
import type { AiAsset } from "@/lib/assets";
import type { Estate } from "@/lib/estate";
import { AI_TOOLS, toolLabel } from "@/lib/connectors/catalog";
import { PROJECTS } from "@/lib/connectors/directory";

const TIER_TONE = { minimal: "safe", limited: "info", high: "risk" } as const;
const STATUS_TONE = { approved: "safe", under_review: "warn", suspended: "risk" } as const;
const STATUS_LABEL = { approved: "Approved", under_review: "Under review", suspended: "Suspended" } as const;

const EMPTY = {
  name: "", aiTool: "chatgpt", ownerName: "", department: "", project: "",
  dataSensitivity: "internal", riskTier: "limited", riskRationale: "",
};

export default function AssetsPage() {
  const { allows, user, loading } = useAuth();
  const canWrite = allows("assets:write");
  const canSync = allows("connectors:sync");
  const [assets, setAssets] = useState<AiAsset[] | null>(null);
  const [estate, setEstate] = useState<Estate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [showForm, setShowForm] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const a = await fetch("/api/assets");
    if (!a.ok) {
      setError(a.status === 403 || a.status === 401 ? "Your role cannot view the AI registry." : "Could not load the registry.");
      return;
    }
    setAssets((await a.json()).assets);
    const e = await fetch("/api/estate");
    if (e.ok) setEstate((await e.json()).estate);
  }, []);

  useEffect(() => {
    if (!loading && user) load();
    if (!loading && !user) setError("Sign in to view the AI registry.");
  }, [loading, user, load]);

  async function setStatus(id: string, status: string) {
    setBusy(true);
    const res = await fetch(`/api/assets/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) });
    setBusy(false);
    setConfirming(null);
    if (!res.ok) setError((await res.json()).error ?? "Update failed");
    else load();
  }

  async function register(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch("/api/assets", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...form, project: form.project || null, lastReview: new Date().toISOString().slice(0, 10) }) });
    setBusy(false);
    if (!res.ok) return setError((await res.json()).error ?? "Could not register");
    setForm(EMPTY);
    setShowForm(false);
    load();
  }

  async function syncNow() {
    setBusy(true);
    setSyncMsg(null);
    const res = await fetch("/api/connectors/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    setBusy(false);
    const data = await res.json();
    if (!res.ok) return setSyncMsg(data.error ?? "Sync failed");
    const total = (data.results as { ingested: number }[]).reduce((s, r) => s + r.ingested, 0);
    setSyncMsg(`Pulled ${total} records from ${data.results.length} feeds (simulated in this demo).`);
    load();
  }

  const input = "w-full bg-elevated border border-line-strong rounded px-3 py-1.5 text-sm text-ink focus:outline-none focus:border-signal";
  const label = "block text-xs font-mono text-ink-faint uppercase tracking-widest mb-1";

  return (
    <div className="max-w-[88rem] mx-auto px-6 py-10">
      <div className="flex items-start justify-between gap-4 mb-1">
        <div>
          <h1 className="text-ink text-lg font-medium">AI registry</h1>
          <p className="text-ink-dim text-sm">
            The firm&apos;s inventory of AI systems: who owns each one, what data it touches, how risky it is, and whether it is allowed to run.
          </p>
        </div>
        <div className="flex gap-2 shrink-0">
          {canSync && (
            <button onClick={syncNow} disabled={busy} className="px-3 py-1.5 text-sm border border-line-strong rounded text-ink-dim hover:text-ink hover:border-signal disabled:opacity-50">
              Sync feeds now
            </button>
          )}
          {canWrite && (
            <button onClick={() => setShowForm((s) => !s)} className="px-3 py-1.5 text-sm bg-signal text-[#1A1305] rounded font-medium hover:bg-signal-bright">
              {showForm ? "Cancel" : "Register an AI system"}
            </button>
          )}
        </div>
      </div>
      {syncMsg && <p className="text-safe text-xs font-mono mt-2">{syncMsg}</p>}
      {error && <p className="text-risk text-sm mt-3" role="alert">{error}</p>}
      {!canWrite && assets && <p className="text-ink-faint text-xs mt-2">Read-only for your role. Admins can register, change and suspend systems.</p>}

      {showForm && canWrite && (
        <form onSubmit={register} className="border border-line rounded-lg bg-surface p-5 mt-5 grid grid-cols-3 gap-4">
          <div>
            <label className={label}>Name</label>
            <input required className={input} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Perplexity (research)" />
          </div>
          <div>
            <label className={label}>AI product</label>
            <select className={input} value={form.aiTool} onChange={(e) => setForm({ ...form, aiTool: e.target.value })}>
              {Object.values(AI_TOOLS).map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
          </div>
          <div>
            <label className={label}>Project (optional)</label>
            <select className={input} value={form.project} onChange={(e) => setForm({ ...form, project: e.target.value })}>
              <option value="">Whole firm</option>
              {PROJECTS.map((p) => <option key={p}>{p}</option>)}
            </select>
          </div>
          <div>
            <label className={label}>Owner</label>
            <input required className={input} value={form.ownerName} onChange={(e) => setForm({ ...form, ownerName: e.target.value })} />
          </div>
          <div>
            <label className={label}>Department</label>
            <input className={input} value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={label}>Data</label>
              <select className={input} value={form.dataSensitivity} onChange={(e) => setForm({ ...form, dataSensitivity: e.target.value })}>
                {["public", "internal", "confidential", "restricted"].map((v) => <option key={v}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className={label}>Risk tier</label>
              <select className={input} value={form.riskTier} onChange={(e) => setForm({ ...form, riskTier: e.target.value })}>
                {["minimal", "limited", "high"].map((v) => <option key={v}>{v}</option>)}
              </select>
            </div>
          </div>
          <div className="col-span-3">
            <label className={label}>Why this risk tier?</label>
            <input className={input} value={form.riskRationale} onChange={(e) => setForm({ ...form, riskRationale: e.target.value })} placeholder="One sentence a reviewer can check" />
          </div>
          <div className="col-span-3 flex justify-end">
            <button disabled={busy} className="px-4 py-1.5 text-sm bg-signal text-[#1A1305] rounded font-medium hover:bg-signal-bright disabled:opacity-50">Register</button>
          </div>
        </form>
      )}

      {estate && estate.unregistered.length > 0 && (
        <div className="border border-risk/40 bg-risk/10 rounded-lg p-5 mt-6">
          <p className="text-ink text-sm font-medium mb-1">Discovered but not registered</p>
          <p className="text-ink-dim text-sm mb-3">These tools appear in usage data, but no one has approved them or taken ownership.</p>
          <ul className="space-y-2">
            {estate.unregistered.map((u) => (
              <li key={u.aiTool} className="flex items-center justify-between gap-4 text-sm">
                <span className="text-ink">{u.label} <span className="text-ink-faint">— {u.requests} requests{u.people ? `, ${u.people} people` : ""}</span></span>
                {canWrite && (
                  <button
                    onClick={() => { setForm({ ...EMPTY, aiTool: u.aiTool, name: u.label }); setShowForm(true); window.scrollTo({ top: 0, behavior: "smooth" }); }}
                    className="px-2.5 py-1 text-xs border border-line-strong rounded text-ink-dim hover:text-ink hover:border-signal"
                  >
                    Register it
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {assets && (
        <div className="border border-line rounded-lg bg-surface mt-6 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-ink-faint text-xs text-left border-b border-line">
                {["AI system", "Owner", "Data", "Risk", "Status", "Control", "Last review", ""].map((h) => (
                  <th key={h} className="font-normal px-4 py-3 whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {assets.map((a) => (
                <tr key={a.id} className="border-b border-line last:border-0 align-top">
                  <td className="px-4 py-3 min-w-[16rem]">
                    <p className="text-ink font-medium">{a.name}</p>
                    <p className="text-ink-faint text-xs">{toolLabel(a.aiTool)} · {a.kind}{a.project ? ` · ${a.project}` : ""}</p>
                    {a.riskRationale && <p className="text-ink-dim text-xs mt-1 max-w-sm">{a.riskRationale}</p>}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap"><p className="text-ink">{a.ownerName || "—"}</p><p className="text-ink-faint text-xs">{a.department}</p></td>
                  <td className="px-4 py-3 text-ink-dim capitalize">{a.dataSensitivity}</td>
                  <td className="px-4 py-3"><Badge tone={TIER_TONE[a.riskTier]}>{a.riskTier}</Badge></td>
                  <td className="px-4 py-3"><Badge tone={STATUS_TONE[a.status]}>{STATUS_LABEL[a.status]}</Badge></td>
                  <td className="px-4 py-3"><Badge tone={a.enforcement === "enforce" ? "info" : "neutral"}>{a.enforcement === "enforce" ? "Can block" : "Report only"}</Badge></td>
                  <td className="px-4 py-3 text-ink-dim whitespace-nowrap font-mono text-xs">{a.lastReview ?? "never"}</td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    {canWrite && (
                      a.status === "suspended" ? (
                        <button disabled={busy} onClick={() => setStatus(a.id, "approved")} className="px-2.5 py-1 text-xs border border-safe/40 text-safe rounded hover:bg-safe/10">Reinstate</button>
                      ) : confirming === a.id ? (
                        <span className="inline-flex gap-1.5">
                          <button disabled={busy} onClick={() => setStatus(a.id, "suspended")} className="px-2.5 py-1 text-xs bg-risk text-white rounded">Confirm suspend</button>
                          <button onClick={() => setConfirming(null)} className="px-2 py-1 text-xs text-ink-dim">Cancel</button>
                        </span>
                      ) : (
                        <button onClick={() => setConfirming(a.id)} className="px-2.5 py-1 text-xs border border-risk/40 text-risk rounded hover:bg-risk/10">Suspend</button>
                      )
                    )}
                  </td>
                </tr>
              ))}
              {assets.length === 0 && <tr><td colSpan={8} className="px-4 py-10 text-center text-ink-dim">No AI systems registered yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-4 space-y-1 text-xs text-ink-faint">
        <p><span className="text-ink-dim">Can block</span> — traffic passes through Clarion&apos;s gateway, so suspending the system stops new requests immediately.</p>
        <p><span className="text-ink-dim">Report only</span> — Clarion reads the vendor&apos;s audit feed after the fact. Suspending records the decision in the audit log and marks the system suspended everywhere; the vendor must still be told to switch it off.</p>
        <p>Feeds for Copilot, ChatGPT, Databricks and network logs are simulated in this demo. Claude traffic is live.</p>
      </div>
    </div>
  );
}
