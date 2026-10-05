"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/AuthProvider";

interface NavItem {
  href: string;
  label: string;
  /** Permission needed to see this link. Omitted = always shown. */
  permission?: string;
}

const DIRECT_ITEMS: NavItem[] = [
  { href: "/playground", label: "Live console", permission: "console:use" },
  { href: "/dashboard", label: "Command center", permission: "dashboard:view" },
  { href: "/governance", label: "Governance", permission: "governance:read_raw" },
  { href: "/assets", label: "AI registry", permission: "assets:read" },
  { href: "/approvals", label: "Approvals", permission: "approvals:read" },
  { href: "/policies", label: "Policies", permission: "policies:read" },
  { href: "/compliance", label: "Compliance", permission: "audit:read" },
];

// Grouped separately from the direct items above — these are all
// read-only reference material (rates, sample prompts, integration
// docs), not something anyone acts on, so collapsing them behind one
// heading trades a small amount of at-a-glance visibility for a
// meaningfully shorter primary nav. Nothing about the three pages
// themselves changes — same routes, same content, just reached one
// click deeper.
const REFERENCE_ITEMS = [
  { href: "/pricing", label: "Pricing" },
  { href: "/examples", label: "Prompt examples" },
  { href: "/integrations", label: "Integrations" },
];

// Purely additive — these three pages were reachable only by direct URL
// before this. Policies deliberately stays in the primary nav rather
// than moving here too; consolidating everything admin-related into one
// menu was considered, but that would mean relocating something already
// working, which is exactly the kind of change worth a separate,
// deliberate decision rather than bundling it into this lower-risk pass.
const ADMIN_ITEMS: NavItem[] = [
  { href: "/tools", label: "Tools", permission: "tools:read" },
  { href: "/simulator", label: "Simulator", permission: "simulator:use" },
  { href: "/audit", label: "Audit log", permission: "audit:read" },
  { href: "/report", label: "Governance report", permission: "audit:read" },
  { href: "/settings/users", label: "Users", permission: "users:manage" },
  { href: "/settings/keys", label: "API Keys", permission: "keys:manage" },
];

/** Polled periodically rather than pushed — Clarion has no real-time/websocket layer, and adding one just for this would be disproportionate new infrastructure. This is a deliberately lightweight stand-in for real notifications, not a claim to be one. */
const APPROVAL_POLL_INTERVAL_MS = 30_000;

function isItemActive(pathname: string, href: string): boolean {
  // startsWith, not exact match, so nested routes under a section
  // (e.g. a future /pricing/details) still highlight the right tab.
  return pathname === href || pathname.startsWith(href + "/");
}

/**
 * Reusable so a second grouping (e.g. admin-configuration pages) can
 * reuse the exact same open/close and active-state behavior later,
 * rather than a second, subtly-different one-off implementation.
 */
function NavDropdown({ label, items, pathname }: { label: string; items: { href: string; label: string }[]; pathname: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const isActiveGroup = items.some((item) => isItemActive(pathname, item.href));

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`relative flex items-center gap-1 pb-1 transition-colors ${
          isActiveGroup ? "text-signal-bright font-medium" : "text-ink-dim hover:text-ink"
        }`}
      >
        {label}
        <svg
          width="10"
          height="10"
          viewBox="0 0 10 10"
          fill="none"
          className={`transition-transform ${open ? "rotate-180" : ""}`}
        >
          <path d="M2 3.5L5 6.5L8 3.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {isActiveGroup && <span className="absolute left-0 right-0 -bottom-[1px] h-[2px] bg-signal rounded-full" />}
      </button>
      {open && (
        <div className="absolute top-full left-0 mt-2 min-w-[170px] bg-surface border border-line rounded-lg shadow-lg py-1 z-50">
          {items.map((item) => {
            const isActive = isItemActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setOpen(false)}
                className={`block px-3 py-2 text-sm transition-colors ${
                  isActive ? "text-signal-bright bg-elevated" : "text-ink-dim hover:text-ink hover:bg-elevated"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function NavLinks() {
  const pathname = usePathname();
  const { allows, user, demoMode } = useAuth();
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const canSeeApprovals = allows("approvals:read");
  const visible = (items: NavItem[]) => items.filter((i) => !i.permission || allows(i.permission));
  const adminItems = visible(ADMIN_ITEMS);

  useEffect(() => {
    if (!canSeeApprovals) return;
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
  }, [canSeeApprovals, user?.id]);

  return (
    <nav className="flex items-center gap-5 text-sm whitespace-nowrap">
      {visible(DIRECT_ITEMS).map((item) => {
        const isActive = isItemActive(pathname, item.href);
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
      {demoMode && (
        <Link href="/demo" className={`transition-colors ${isItemActive(pathname, "/demo") ? "text-signal-bright font-medium" : "text-signal hover:text-signal-bright"}`}>
          Demo guide
        </Link>
      )}
      <NavDropdown label="Reference" items={REFERENCE_ITEMS} pathname={pathname} />
      {adminItems.length > 0 && <NavDropdown label="Admin" items={adminItems} pathname={pathname} />}
    </nav>
  );
}
