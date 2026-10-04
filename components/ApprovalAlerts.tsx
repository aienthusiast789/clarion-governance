"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";

const POLL_MS = 8_000;

/**
 * Pops a notice when a NEW approval appears, so the Approver sees it without
 * watching the nav badge. Polling, not websockets: a deliberately small
 * stand-in for real push notifications. Only shown to people whose role can
 * see approvals, and never on the approvals page itself.
 */
export function ApprovalAlerts() {
  const { allows, user, loading } = useAuth();
  const pathname = usePathname();
  const last = useRef<number | null>(null);
  const [toast, setToast] = useState<{ count: number; added: number } | null>(null);
  const canSee = !loading && allows("approvals:read");

  useEffect(() => {
    if (!canSee) {
      last.current = null;
      return;
    }
    let cancelled = false;
    async function poll() {
      try {
        const res = await fetch("/api/approvals/count", { cache: "no-store" });
        const data = await res.json();
        const count: number = data.count ?? 0;
        if (cancelled) return;
        if (last.current !== null && count > last.current) {
          setToast({ count, added: count - last.current });
        }
        last.current = count;
      } catch {
        // A missed poll is harmless; try again next tick.
      }
    }
    poll();
    const id = setInterval(poll, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [canSee, user?.id]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 12_000);
    return () => clearTimeout(t);
  }, [toast]);

  if (!toast || pathname === "/approvals") return null;

  return (
    <div
      role="alert"
      className="print:hidden fixed bottom-6 right-6 z-50 w-80 bg-surface border border-warn/50 rounded-lg shadow-lg p-4"
    >
      <p className="text-warn text-sm font-medium mb-1">
        {toast.added === 1 ? "New action needs approval" : `${toast.added} new actions need approval`}
      </p>
      <p className="text-ink-dim text-xs mb-3">{toast.count} waiting in total.</p>
      <div className="flex gap-2">
        <Link
          href="/approvals"
          onClick={() => setToast(null)}
          className="bg-signal hover:bg-signal-bright text-[#1A1305] text-xs font-medium rounded px-3 py-1.5 transition-colors"
        >
          Review
        </Link>
        <button
          type="button"
          onClick={() => setToast(null)}
          className="text-ink-dim hover:text-ink text-xs border border-line-strong rounded px-3 py-1.5"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}
