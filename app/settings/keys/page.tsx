"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/Badge";
import { useAdminKey } from "@/lib/useAdminKey";
import { AdminKeyInput } from "@/components/AdminKeyInput";

interface ApiKeyRecord {
  id: string;
  clientId: string;
  label: string;
  keyPrefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revoked: boolean;
  revokedAt: string | null;
}

export default function ApiKeysPage() {
  const [keys, setKeys] = useState<ApiKeyRecord[]>([]);
  const { adminKey, setAdminKey, adminHeaders } = useAdminKey();
  const [loading, setLoading] = useState(true);
  const [clientId, setClientId] = useState("");
  const [label, setLabel] = useState("");
  const [creating, setCreating] = useState(false);
  const [justCreated, setJustCreated] = useState<{ rawKey: string; clientId: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadKeys() {
    setLoading(true);
    try {
      const res = await fetch("/api/keys", { headers: adminHeaders });
      const data = await res.json();
      if (res.ok) setKeys(data.keys);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadKeys();
    // Re-fetch once the admin key becomes available (it loads from
    // sessionStorage asynchronously, after this effect's first run).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminKey]);

  async function createKey() {
    if (!clientId.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await fetch("/api/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...adminHeaders },
        body: JSON.stringify({ clientId: clientId.trim(), label: label.trim() || undefined }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to create key");
        return;
      }
      setJustCreated({ rawKey: data.rawKey, clientId: data.record.clientId });
      setClientId("");
      setLabel("");
      loadKeys();
    } finally {
      setCreating(false);
    }
  }

  async function revoke(id: string) {
    if (!confirm("Revoke this key? Any client using it will get 401 immediately, with no way to undo.")) return;
    await fetch(`/api/keys/${id}`, { method: "DELETE", headers: adminHeaders });
    loadKeys();
  }

  return (
    <div className="max-w-4xl mx-auto px-6 py-10">
      <h1 className="text-ink text-lg font-medium mb-1">API keys</h1>
      <p className="text-ink-dim text-sm mb-8 max-w-2xl">
        Generate, view, and revoke client API keys. Keys are stored hashed — the raw value is shown exactly once,
        at creation. Source: <code className="font-mono text-xs bg-elevated px-1.5 py-0.5 rounded">lib/apiKeys.ts</code>.
      </p>

      <div className="border border-warn/30 bg-warn/10 rounded-lg p-4 mb-8">
        <p className="text-warn text-sm font-medium mb-1">This page has no access control by default</p>
        <p className="text-ink-dim text-sm">
          Anyone who can reach this URL can create or revoke keys, unless you set{" "}
          <code className="font-mono text-xs bg-elevated px-1.5 py-0.5 rounded">ADMIN_KEY</code> in{" "}
          <code className="font-mono text-xs bg-elevated px-1.5 py-0.5 rounded">.env.local</code> — see{" "}
          <code className="font-mono text-xs bg-elevated px-1.5 py-0.5 rounded">lib/adminAuth.ts</code>. It falls
          open by design for local dev, same as everything else in this MVP, but that means this page is not safe
          to deploy publicly as-is. This page is intentionally not linked from the main navigation for that reason
          — bookmark it directly if you need it.
        </p>
      </div>

      <AdminKeyInput adminKey={adminKey} setAdminKey={setAdminKey} />

      {justCreated && (
        <div className="border border-safe/30 bg-safe/10 rounded-lg p-4 mb-8">
          <p className="text-safe text-sm font-medium mb-2">
            Key created for <span className="font-mono">{justCreated.clientId}</span> — copy it now, it won&apos;t
            be shown again
          </p>
          <div className="flex items-center gap-2">
            <code className="flex-1 font-mono text-xs bg-elevated border border-line-strong rounded px-3 py-2 text-ink overflow-x-auto">
              {justCreated.rawKey}
            </code>
            <button
              onClick={() => navigator.clipboard.writeText(justCreated.rawKey)}
              className="text-xs font-mono border border-line-strong text-ink-dim hover:text-ink rounded px-3 py-2"
            >
              Copy
            </button>
          </div>
          <button onClick={() => setJustCreated(null)} className="text-xs text-ink-faint hover:text-ink-dim mt-2">
            Dismiss
          </button>
        </div>
      )}

      <div className="border border-line rounded-lg bg-surface p-5 mb-8">
        <p className="text-ink text-sm font-medium mb-3">Generate a new key</p>
        <div className="grid grid-cols-2 gap-3 mb-3">
          <div>
            <label className="block text-xs font-mono text-ink-faint uppercase tracking-wide mb-1">Client ID</label>
            <input
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder="acme-corp"
              className="w-full bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink"
            />
          </div>
          <div>
            <label className="block text-xs font-mono text-ink-faint uppercase tracking-wide mb-1">
              Label (optional)
            </label>
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Production key"
              className="w-full bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink"
            />
          </div>
        </div>
        {error && <p className="text-risk text-xs mb-2">{error}</p>}
        <button
          onClick={createKey}
          disabled={creating || !clientId.trim()}
          className="bg-signal hover:bg-signal-dim disabled:opacity-40 text-[#1A1305] text-sm font-semibold rounded px-4 py-2 transition-colors"
        >
          {creating ? "Generating…" : "Generate key"}
        </button>
      </div>

      <div className="border border-line rounded-lg bg-surface overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-ink-faint text-xs font-mono uppercase tracking-wide">
              <th className="text-left px-5 py-2 font-medium">Client</th>
              <th className="text-left px-5 py-2 font-medium">Label</th>
              <th className="text-left px-5 py-2 font-medium">Key</th>
              <th className="text-left px-5 py-2 font-medium">Created</th>
              <th className="text-left px-5 py-2 font-medium">Last used</th>
              <th className="text-left px-5 py-2 font-medium">Status</th>
              <th className="text-left px-5 py-2 font-medium"></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={7} className="px-5 py-6 text-center text-ink-faint text-sm">
                  Loading…
                </td>
              </tr>
            ) : keys.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-5 py-6 text-center text-ink-faint text-sm">
                  No keys yet — generate one above.
                </td>
              </tr>
            ) : (
              keys.map((k) => (
                <tr key={k.id} className="border-b border-line last:border-0">
                  <td className="px-5 py-2.5 text-ink font-mono text-xs">{k.clientId}</td>
                  <td className="px-5 py-2.5 text-ink-dim text-xs">{k.label}</td>
                  <td className="px-5 py-2.5 text-ink-dim font-mono text-xs">{k.keyPrefix}…</td>
                  <td className="px-5 py-2.5 text-ink-faint text-xs">{new Date(k.createdAt).toLocaleDateString()}</td>
                  <td className="px-5 py-2.5 text-ink-faint text-xs">
                    {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : "Never"}
                  </td>
                  <td className="px-5 py-2.5">
                    {k.revoked ? <Badge tone="risk">Revoked</Badge> : <Badge tone="safe">Active</Badge>}
                  </td>
                  <td className="px-5 py-2.5">
                    {!k.revoked && (
                      <button onClick={() => revoke(k.id)} className="text-risk text-xs hover:underline">
                        Revoke
                      </button>
                    )}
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
