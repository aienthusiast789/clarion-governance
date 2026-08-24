import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Clarion — Agentic AI Governance",
  description: "Governs every model call, agent action, and subagent spawn in real time: cost, sensitive data, destructive actions, and spend caps.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="min-h-screen flex flex-col">
          <header className="border-b border-line bg-surface sticky top-0 z-10">
            <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
              <Link href="/" className="flex items-center gap-2.5">
                <svg width="24" height="24" viewBox="0 0 28 28" fill="none">
                  <circle cx="14" cy="14" r="12.5" stroke="#D9A64B" strokeWidth="1.5" />
                  <circle cx="14" cy="14" r="7" stroke="#F0C875" strokeWidth="1.5" />
                  <circle cx="14" cy="14" r="2" fill="#F0C875" />
                </svg>
                <span className="font-display text-lg text-ink tracking-tight" style={{ fontWeight: 800 }}>
                  Clarion
                </span>
              </Link>
              <nav className="flex items-center gap-6 text-sm">
                <Link href="/playground" className="text-ink-dim hover:text-ink transition-colors">
                  Live console
                </Link>
                <Link href="/dashboard" className="text-ink-dim hover:text-ink transition-colors">
                  Command center
                </Link>
                <Link href="/compliance" className="text-ink-dim hover:text-ink transition-colors">
                  Compliance
                </Link>
                <Link href="/settings/keys" className="text-ink-dim hover:text-ink transition-colors">
                  API keys
                </Link>
                <Link href="/pricing" className="text-ink-dim hover:text-ink transition-colors">
                  Pricing
                </Link>
                <Link href="/examples" className="text-ink-dim hover:text-ink transition-colors">
                  Prompt examples
                </Link>
                <Link href="/integrations" className="text-ink-dim hover:text-ink transition-colors">
                  Integrations
                </Link>
                <a
                  href="https://github.com"
                  className="text-ink-dim hover:text-ink transition-colors font-mono text-xs border border-line-strong rounded px-2 py-1"
                >
                  README
                </a>
              </nav>
            </div>
          </header>
          <main className="flex-1">{children}</main>
        </div>
      </body>
    </html>
  );
}
