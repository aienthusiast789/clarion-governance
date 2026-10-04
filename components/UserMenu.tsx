"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { Badge } from "@/components/Badge";
import { ROLE_INFO } from "@/lib/rbac";

const ROLE_TONE = { admin: "warn", approver: "safe", auditor: "info", viewer: "neutral" } as const;

export function UserMenu() {
  const { user, logout, loading } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  if (loading) return null;

  if (!user) {
    return (
      <Link
        href="/login"
        className="text-ink-dim hover:text-ink transition-colors text-xs border border-line-strong rounded px-2.5 py-1"
      >
        Sign in
      </Link>
    );
  }

  const initials = user.name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex items-center gap-2 whitespace-nowrap rounded-full border border-line-strong pl-1 pr-3 py-1 hover:border-signal-dim transition-colors"
      >
        <span className="w-6 h-6 rounded-full bg-signal-dim text-signal-bright text-[11px] font-bold flex items-center justify-center">
          {initials || "?"}
        </span>
        <span className="text-xs text-ink">{user.name}</span>
        <Badge tone={ROLE_TONE[user.role]}>{ROLE_INFO[user.role].label}</Badge>
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-2 w-72 bg-surface border border-line rounded-lg shadow-lg z-50 p-4">
          <p className="text-ink text-sm font-medium">{user.name}</p>
          <p className="text-ink-faint text-xs font-mono mb-3">{user.email}</p>
          <p className="text-ink-dim text-xs mb-1">
            <span className="text-ink">{ROLE_INFO[user.role].label}.</span> {ROLE_INFO[user.role].summary}
          </p>
          {user.clientId && (
            <p className="text-ink-faint text-xs font-mono mt-2">Organization: {user.clientId}</p>
          )}
          <button
            type="button"
            onClick={logout}
            className="mt-4 w-full text-sm text-ink border border-line-strong rounded px-3 py-1.5 hover:bg-elevated transition-colors"
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
