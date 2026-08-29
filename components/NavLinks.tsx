"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

const NAV_ITEMS = [
  { href: "/playground", label: "Live console" },
  { href: "/dashboard", label: "Command center" },
  { href: "/governance", label: "Governance" },
  { href: "/approvals", label: "Approvals" },
  { href: "/compliance", label: "Compliance" },
  { href: "/pricing", label: "Pricing" },
  { href: "/examples", label: "Prompt examples" },
  { href: "/integrations", label: "Integrations" },
];

/** Polled periodically rather than pushed — Clarion has no real-time/websocket layer, and adding one just for this would be disproportionate new infrastructure. This is a deliberately lightweight stand-in for real notifications, not a claim to be one. */
const APPROVAL_POLL_INTERVAL_MS = 30_000;

export function NavLinks() {
  const pathname = usePathname();
  const [pendingApprovals, setPendingApprovals] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function poll() {
      try {
        const res = await fetch("/api/approvals/count");
        const data = await res.json();
        if (!cancelled) setPendingApprovals(data.count ?? 0);
      } catch {
        // Silently skip a failed poll — this is a passive visibility aid, not critical functionality worth surfacing an error for.
      }
    }
    poll();
    const interval = setInterval(poll, APPROVAL_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  return (
    <nav className="flex items-center gap-6 text-sm">
      {NAV_ITEMS.map((item) => {
        // startsWith, not exact match, so nested routes under a section
        // (e.g. a future /pricing/details) still highlight the right tab.
        const isActive = pathname === item.href || pathname.startsWith(item.href + "/");
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={isActive ? "page" : undefined}
            className={`relative pb-1 transition-colors ${
              isActive ? "text-signal-bright font-medium" : "text-ink-dim hover:text-ink"
            }`}
          >
            {item.label}
            {item.href === "/approvals" && pendingApprovals > 0 && (
              <span className="ml-1.5 inline-flex items-center justify-center min-w-[1.1rem] h-[1.1rem] px-1 rounded-full bg-warn text-[#1A1305] text-[10px] font-bold font-mono align-middle">
                {pendingApprovals}
              </span>
            )}
            {isActive && (
              <span className="absolute left-0 right-0 -bottom-[1px] h-[2px] bg-signal rounded-full" />
            )}
          </Link>
        );
      })}
      <a
        href="https://github.com"
        className="text-ink-dim hover:text-ink transition-colors font-mono text-xs border border-line-strong rounded px-2 py-1"
      >
        README
      </a>
    </nav>
  );
}
