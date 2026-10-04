import type { Metadata } from "next";
import Link from "next/link";
import { NavLinks } from "@/components/NavLinks";
import { AuthProvider } from "@/components/AuthProvider";
import { UserMenu } from "@/components/UserMenu";
import { ApprovalAlerts } from "@/components/ApprovalAlerts";
import "./globals.css";

export const metadata: Metadata = {
  title: "Clarion — Agentic AI Governance",
  description: "Governs every model call, agent action, and subagent spawn in real time: cost, sensitive data, destructive actions, and spend caps.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AuthProvider>
        <div className="min-h-screen flex flex-col">
          <header className="border-b border-line bg-surface sticky top-0 z-10 print:hidden">
            <div className="max-w-[88rem] mx-auto px-6 h-16 flex items-center justify-between gap-6">
              <Link href="/" className="flex items-center gap-2.5 shrink-0">
                <svg width="24" height="24" viewBox="0 0 28 28" fill="none">
                  <circle cx="14" cy="14" r="12.5" stroke="#D9A64B" strokeWidth="1.5" />
                  <circle cx="14" cy="14" r="7" stroke="#F0C875" strokeWidth="1.5" />
                  <circle cx="14" cy="14" r="2" fill="#F0C875" />
                </svg>
                <span className="font-display text-lg text-ink tracking-tight" style={{ fontWeight: 800 }}>
                  Clarion
                </span>
              </Link>
              <div className="flex items-center gap-5">
                <NavLinks />
                <UserMenu />
              </div>
            </div>
          </header>
          <main className="flex-1">{children}</main>
          <ApprovalAlerts />
        </div>
        </AuthProvider>
      </body>
    </html>
  );
}
