"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/Badge";
import { useAuth } from "@/components/AuthProvider";
import { ROLES, ROLE_INFO, type Role } from "@/lib/rbac";

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  active: boolean;
  lastLoginAt: string | null;
}

const ROLE_TONE = { admin: "warn", approver: "safe", auditor: "info", viewer: "neutral" } as const;

export default function UsersPage() {
  const { user: me, allows, loading: authLoading } = useAuth();
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ email: "", name: "", password: "", role: "viewer" as Role });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/users");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not load users");
        return;
      }
      setUsers(data.users);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authLoading && allows("users:manage")) load();
    else if (!authLoading) setLoading(false);
  }, [authLoading, allows, load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not create user");
        return;
      }
      setForm({ email: "", name: "", password: "", role: "viewer" });
      await load();
    } finally {
      setSaving(false);
    }
  }

  async function patch(id: string, body: Record<string, unknown>) {
    setError(null);
    const res = await fetch(`/api/users/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "Update failed");
    }
    await load();
  }

  if (!authLoading && !allows("users:manage")) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-10">
        <div className="border border-line rounded-lg bg-surface p-6 text-center">
          <p className="text-ink text-sm font-medium mb-1">Administrators only</p>
          <p className="text-ink-dim text-sm">Your role can&apos;t manage users.</p>
        </div>
      </div>
    );
  }

  const input = "w-full bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink";
  const label = "block text-xs font-mono text-ink-faint uppercase tracking-wide mb-1";

  return (
    <div className="max-w-5xl mx-auto px-6 py-10">
      <h1 className="text-ink text-lg font-medium mb-1">Users &amp; roles</h1>
      <p className="text-ink-dim text-sm mb-6 max-w-2xl">
        Each person gets one role. Role changes and deactivations sign that person out immediately, and every change is
        written to the audit log.
      </p>

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-8">
        {ROLES.map((r) => (
          <div key={r} className="border border-line rounded-lg bg-surface p-3">
            <Badge tone={ROLE_TONE[r]}>{ROLE_INFO[r].label}</Badge>
            <p className="text-ink-dim text-xs mt-2">{ROLE_INFO[r].summary}</p>
          </div>
        ))}
      </div>

      {error && (
        <div role="alert" className="border border-risk/30 bg-risk/10 rounded-lg p-3 mb-6 text-risk text-sm">
          {error}
        </div>
      )}

      <form onSubmit={create} className="border border-line rounded-lg bg-surface p-5 mb-8">
        <p className="text-ink text-sm font-medium mb-3">Add a user</p>
        <div className="grid sm:grid-cols-2 gap-3 mb-3">
          <div>
            <label className={label}>Name</label>
            <input className={input} required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div>
            <label className={label}>Email</label>
            <input className={input} type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <div>
            <label className={label}>Temporary password (10+ chars)</label>
            <input className={input} type="password" autoComplete="new-password" required minLength={10} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </div>
          <div>
            <label className={label}>Role</label>
            <select className={input} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_INFO[r].label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="bg-signal hover:bg-signal-bright disabled:opacity-50 text-[#1A1305] font-medium rounded px-4 py-2 text-sm transition-colors"
        >
          {saving ? "Adding…" : "Add user"}
        </button>
      </form>

      {loading ? (
        <p className="text-ink-faint text-sm">Loading…</p>
      ) : (
        <div className="border border-line rounded-lg bg-surface overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-ink-faint text-xs font-mono uppercase tracking-wide border-b border-line">
                <th className="px-4 py-2">User</th>
                <th className="px-4 py-2">Role</th>
                <th className="px-4 py-2">Last sign-in</th>
                <th className="px-4 py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const isMe = me?.id === u.id;
                return (
                  <tr key={u.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-3">
                      <div className="text-ink">
                        {u.name} {isMe && <span className="text-ink-faint text-xs">(you)</span>}
                      </div>
                      <div className="text-ink-faint text-xs font-mono">{u.email}</div>
                    </td>
                    <td className="px-4 py-3">
                      <select
                        aria-label={`Role for ${u.name}`}
                        value={u.role}
                        disabled={isMe}
                        onChange={(e) => patch(u.id, { role: e.target.value })}
                        className="bg-elevated border border-line-strong rounded px-2 py-1 text-sm text-ink disabled:opacity-50"
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {ROLE_INFO[r].label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3 text-ink-dim text-xs font-mono">
                      {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : "never"}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        disabled={isMe}
                        onClick={() => patch(u.id, { active: !u.active })}
                        className={`text-xs rounded px-2.5 py-1 border disabled:opacity-40 ${
                          u.active ? "border-safe/40 text-safe" : "border-risk/40 text-risk"
                        }`}
                      >
                        {u.active ? "Active — deactivate" : "Inactive — reactivate"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
