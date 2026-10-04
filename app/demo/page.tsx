"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/Badge";
import { useAuth } from "@/components/AuthProvider";

interface Step {
  title: string;
  narrative: string;
  decision: "ALLOW" | "BLOCK" | "APPROVAL";
  reason: string;
  approvalId?: string;
}

const TONE = { ALLOW: "safe", BLOCK: "risk", APPROVAL: "warn" } as const;

const SCRIPT = [
  { who: "Priya (Admin)", what: "Open Users and Policies. She configures everything. Open Approvals: it's read-only for her, because admins can't approve." },
  { who: "Run the scenario", what: "Click the button below. An agent tries three actions: one allowed, one blocked, one held for approval." },
  { who: "Marcus (Approver)", what: "Sign out, sign in as Marcus. Approvals now shows buttons. Approve the delete Priya triggered. The request carries her name; the decision carries his." },
  { who: "Marcus again", what: "Try to approve the request attributed to Marcus himself. It's refused: nobody approves their own request." },
  { who: "Elena (Auditor)", what: "Open the Audit log and click Verify integrity. Every step above is there, hash-chained. She can read everything and change nothing." },
  { who: "Sam (Viewer)", what: "The dashboard shows spend and risk totals. No prompts, no responses, no admin menu." },
];

export default function DemoPage() {
  const { user, can, demoMode, loading } = useAuth();
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [busy, setBusy] = useState<"run" | "reset" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function call(kind: "run" | "reset") {
    setBusy(kind);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(kind === "run" ? "/api/demo/scenario" : "/api/demo/reset", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Request failed");
        return;
      }
      if (kind === "run") setSteps(data.steps);
      else {
        setSteps(null);
        setNotice("Demo data reset to the starting state.");
      }
    } finally {
      setBusy(null);
    }
  }

  if (!loading && !demoMode) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-10 text-ink-dim text-sm">This page is only available when the deployment is in demo mode.</div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-6 py-10">
      <h1 className="text-ink text-lg font-medium mb-1">Demo guide</h1>
      <p className="text-ink-dim text-sm mb-6 max-w-2xl">
        Everything here is synthetic: an invented company, invented people, and no real model calls. Switch accounts from
        the menu at the top right (sign out, then pick another persona).
      </p>

      <ol className="border border-line rounded-lg bg-surface divide-y divide-line mb-8">
        {SCRIPT.map((s, i) => (
          <li key={s.who} className="p-4 flex gap-4">
            <span className="text-signal font-mono text-sm w-5">{i + 1}</span>
            <div>
              <p className="text-ink text-sm font-medium">{s.who}</p>
              <p className="text-ink-dim text-sm">{s.what}</p>
            </div>
          </li>
        ))}
      </ol>

      <div className="flex flex-wrap gap-3 mb-6">
        <button
          type="button"
          disabled={busy !== null || !user || !can("console:use")}
          onClick={() => call("run")}
          className="bg-signal hover:bg-signal-bright disabled:opacity-40 text-[#1A1305] font-medium rounded px-4 py-2 text-sm transition-colors"
        >
          {busy === "run" ? "Running…" : "Run the scenario"}
        </button>
        <button
          type="button"
          disabled={busy !== null || !user || !can("demo:reset")}
          onClick={() => call("reset")}
          className="border border-line-strong text-ink hover:bg-elevated disabled:opacity-40 rounded px-4 py-2 text-sm transition-colors"
        >
          {busy === "reset" ? "Resetting…" : "Reset demo data"}
        </button>
      </div>
      {!user && <p className="text-ink-faint text-xs mb-4">Sign in to run the scenario.</p>}
      {user && !can("console:use") && <p className="text-ink-faint text-xs mb-4">Your role can&apos;t run the scenario. Sign in as the Admin, Approver or Auditor.</p>}
      {user && !can("demo:reset") && <p className="text-ink-faint text-xs mb-4">Only the Admin can reset the demo.</p>}

      {error && <div role="alert" className="border border-risk/30 bg-risk/10 rounded-lg p-3 mb-4 text-risk text-sm">{error}</div>}
      {notice && <div role="status" className="border border-safe/30 bg-safe/10 rounded-lg p-3 mb-4 text-safe text-sm">{notice}</div>}

      {steps && (
        <div className="space-y-3">
          {steps.map((s) => (
            <div key={s.title} className="border border-line rounded-lg bg-surface p-4">
              <div className="flex items-center gap-2 mb-1">
                <Badge tone={TONE[s.decision]}>{s.decision}</Badge>
                <span className="text-ink text-sm font-medium">{s.title}</span>
              </div>
              <p className="text-ink-dim text-sm">{s.narrative}</p>
              <p className="text-ink-faint text-xs font-mono mt-1">{s.reason}</p>
            </div>
          ))}
          <Link href="/approvals" className="inline-block text-signal hover:text-signal-bright text-sm">
            Go to approvals →
          </Link>
        </div>
      )}
    </div>
  );
}
