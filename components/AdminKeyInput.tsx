"use client";

import { useAuth } from "@/components/AuthProvider";

interface AdminKeyInputProps {
  adminKey: string;
  setAdminKey: (value: string) => void;
}

export function AdminKeyInput({ adminKey, setAdminKey }: AdminKeyInputProps) {
  const { user } = useAuth();
  // A signed-in user is identified by their session; the shared key is only the legacy fallback.
  if (user) return null;
  return (
    <div className="flex items-center gap-2 mb-6">
      <label className="text-xs font-mono text-ink-faint uppercase tracking-wide">Admin key</label>
      <input
        type="password"
        value={adminKey}
        onChange={(e) => setAdminKey(e.target.value)}
        placeholder="Enter to unlock admin views on this page"
        className="w-72 bg-elevated border border-line-strong rounded px-3 py-1.5 text-sm text-ink font-mono"
      />
      {adminKey && <span className="text-safe text-xs font-mono">● set for this session</span>}
    </div>
  );
}
