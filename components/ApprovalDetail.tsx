"use client";

import { useState } from "react";
import { Badge } from "@/components/Badge";
import { ApprovalRecord } from "@/lib/types";
import { FLAG_LABELS, redactSensitiveData, scanForSensitiveData } from "@/lib/dlp";
import { ACTION_LABELS, scanForDestructiveActions } from "@/lib/actionSafety";

/**
 * Everything an approver needs to decide on one screen: what exactly the
 * agent tried, which policy held it, who asked, and what Clarion's scanners
 * found. Sensitive values are masked before they are shown, so the person
 * approving never has to see a raw card number to judge the request.
 */
export function ApprovalDetail({ approval }: { approval: ApprovalRecord }) {
  const [open, setOpen] = useState(false);
  const req = approval.originalRequest as Record<string, unknown>;
  const raw = JSON.stringify(req, null, 2);
  const dlp = scanForSensitiveData(raw, "prompt");
  const actions = scanForDestructiveActions(raw, "prompt");
  const shown = redactSensitiveData(raw);

  const rows: [string, string | null][] = [
    ["Tool", typeof req.toolId === "string" ? req.toolId : null],
    ["Action type", typeof req.actionClass === "string" ? req.actionClass : approval.actionType],
    ["Destination", typeof req.destination === "string" ? req.destination : null],
    ["Policy", approval.policyId ? `${approval.policyId} v${approval.policyVersion ?? "?"}` : null],
    ["Requested by", approval.requestedBy ?? "machine caller (API key)"],
    ["Requested at", new Date(approval.requestedAt).toLocaleString()],
    ["Trace id", approval.traceId],
  ];

  return (
    <div className="mb-3">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="text-signal hover:text-signal-bright text-xs font-mono"
      >
        {open ? "Hide details ▲" : "Show details ▼"}
      </button>
      {open && (
        <div className="mt-3 border border-line rounded-md bg-elevated p-4 space-y-4">
          <dl className="grid grid-cols-[110px_1fr] gap-x-4 gap-y-1.5 text-xs">
            {rows
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-ink-faint font-mono uppercase tracking-wide">{k}</dt>
                  <dd className="text-ink break-all">{v}</dd>
                </div>
              ))}
          </dl>

          <div>
            <p className="text-ink-faint text-xs font-mono uppercase tracking-wide mb-1.5">Scanner findings</p>
            {dlp.length === 0 && actions.length === 0 ? (
              <p className="text-safe text-xs">No sensitive data or destructive patterns found in the request.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {dlp.map((f) => (
                  <Badge key={f.category} tone="risk">
                    {FLAG_LABELS[f.category]} ×{f.count}
                  </Badge>
                ))}
                {actions.map((f, i) => (
                  <Badge key={`${f.category}-${i}`} tone="warn">
                    {ACTION_LABELS[f.category]}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          <div>
            <p className="text-ink-faint text-xs font-mono uppercase tracking-wide mb-1.5">
              Exact request (sensitive values masked)
            </p>
            <pre className="bg-surface border border-line rounded p-3 text-xs text-ink-dim overflow-x-auto whitespace-pre-wrap break-all">
              {shown}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
