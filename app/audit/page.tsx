"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/Badge";
import { useAuth } from "@/components/AuthProvider";

interface Entry {
  seq: number;
  ts: string;
  actorId: string;
  actorRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  details: Record<string, unknown> | null;
  hash: string;
}

interface Verification {
  ok: boolean;
  checked: number;
  brokenAtSeq?: number;
  reason?: string;
}

export default function AuditPage() {
  const { allows, loading: authLoading } = useAuth();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [verification, setVerification] = useState<Verification | null>(null);
  const [verifying, setVerifying] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/audit-log?limit=200");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not load the audit log");
        return;
      }
      setEntries(data.entries);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authLoading && allows("audit:read")) load();
    else if (!authLoading) setLoading(false);
  }, [authLoading, allows, load]);

  async function verify() {
    setVerifying(true);
    try {
      const res = await fetch("/api/audit-log?verify=1&limit=1");
      const data = await res.json().catch(() => ({}));
      if (res.ok) setVerification(data.verification);
      else setError(data.error ?? "Verification failed");
    } finally {
      setVerifying(false);
    }
  }

  if (!authLoading && !allows("audit:read")) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-10">
        <div className="border border-line rounded-lg bg-surface p-6 text-center">
          <p className="text-ink text-sm font-medium mb-1">Admins and auditors only</p>
          <p className="text-ink-dim text-sm">Your role can&apos;t read the audit log.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-6 py-10">
      <h1 className="text-ink text-lg font-medium mb-1">Audit log</h1>
      <p className="text-ink-dim text-sm mb-6 max-w-2xl">
        Who changed governance itself: approvals, policy edits, user and key changes, sign-ins. Entries are append-only
        and hash-chained, so an edited, removed or reordered entry is detectable.
      </p>

      <div className="flex flex-wrap items-center gap-3 mb-6">
        <button
          type="button"
          onClick={verify}
          disabled={verifying}
          className="bg-signal hover:bg-signal-bright disabled:opacity-50 text-[#1A1305] font-medium rounded px-4 py-2 text-sm transition-colors"
        >
          {verifying ? "Verifying…" : "Verify integrity"}
        </button>
        <a
          href="/api/audit-log?format=csv&limit=1000"
          className="text-ink border border-line-strong rounded px-4 py-2 text-sm hover:bg-elevated transition-colors"
        >
          Export CSV
        </a>
        {verification && (
          <span role="status" className={`text-sm ${verification.ok ? "text-safe" : "text-risk"}`}>
            {verification.ok
              ? `✓ Chain intact — ${verification.checked} entries verified`
              : `✗ Tampering detected at entry #${verification.brokenAtSeq}${verification.reason ? ` (${verification.reason})` : ""}`}
          </span>
        )}
      </div>

      {error && (
        <div role="alert" className="border border-risk/30 bg-risk/10 rounded-lg p-3 mb-6 text-risk text-sm">
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-ink-faint text-sm">Loading…</p>
      ) : entries.length === 0 ? (
        <p className="text-ink-faint text-sm">No entries yet.</p>
      ) : (
        <div className="border border-line rounded-lg bg-surface overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-ink-faint text-xs font-mono uppercase tracking-wide border-b border-line">
                <th className="px-4 py-2">#</th>
                <th className="px-4 py-2">Time</th>
                <th className="px-4 py-2">Who</th>
                <th className="px-4 py-2">Action</th>
                <th className="px-4 py-2">Target</th>
                <th className="px-4 py-2">Details</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.seq} className="border-b border-line last:border-0 align-top">
                  <td className="px-4 py-3 text-ink-faint font-mono text-xs">{e.seq}</td>
                  <td className="px-4 py-3 text-ink-dim text-xs font-mono whitespace-nowrap">{new Date(e.ts).toLocaleString()}</td>
                  <td className="px-4 py-3">
                    <div className="text-ink text-xs">{e.actorId}</div>
                    {e.actorRole && <Badge tone="neutral">{e.actorRole}</Badge>}
                  </td>
                  <td className="px-4 py-3 text-ink font-mono text-xs">{e.action}</td>
                  <td className="px-4 py-3 text-ink-dim text-xs font-mono">
                    {e.targetType ? `${e.targetType}:${(e.targetId ?? "").slice(0, 12)}` : "—"}
                  </td>
                  <td className="px-4 py-3 text-ink-faint text-xs font-mono max-w-xs break-words">
                    {e.details ? JSON.stringify(e.details) : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
