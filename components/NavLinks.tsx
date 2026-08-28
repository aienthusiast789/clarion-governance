"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV_ITEMS = [
  { href: "/playground", label: "Live console" },
  { href: "/dashboard", label: "Command center" },
  { href: "/governance", label: "Governance" },
  { href: "/compliance", label: "Compliance" },
  { href: "/pricing", label: "Pricing" },
  { href: "/examples", label: "Prompt examples" },
  { href: "/integrations", label: "Integrations" },
];

export function NavLinks() {
  const pathname = usePathname();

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
