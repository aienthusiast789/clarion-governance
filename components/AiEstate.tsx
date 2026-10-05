"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge } from "@/components/Badge";
import type { Estate, ToolUsage } from "@/lib/estate";
import { toolLabel } from "@/lib/connectors/catalog";
import { useAuth } from "@/components/AuthProvider";

const money = (n: number) => `$${n.toFixed(n >= 10 ? 0 : 2)}`;

function ToolCard({ t }: { t: ToolUsage }) {
  const shadow = !t.registered;
  return (
    <div className={`border rounded-lg bg-surface p-4 flex flex-col gap-3 ${shadow ? "border-risk/40" : "border-line"}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-ink text-sm font-medium leading-tight">{t.label}</p>
          <p className="text-ink-faint text-xs">{t.vendor}</p>
        </div>
        {shadow ? (
          <Badge tone="risk">Not registered</Badge>
        ) : t.assetStatus === "suspended" ? (
          <Badge tone="risk">Suspended</Badge>
        ) : t.assetStatus === "under_review" ? (
          <Badge tone="warn">Under review</Badge>
        ) : (
          <Badge tone="safe">Registered</Badge>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div>
          <p className="font-mono text-lg text-ink">{t.requests}</p>
          <p className="text-ink-faint text-[11px]">requests</p>
        </div>
        <div>
          <p className="font-mono text-lg text-signal">{t.costUsd > 0 ? money(t.costUsd) : "—"}</p>
          <p className="text-ink-faint text-[11px]">{t.mode === "enforce" ? "cost" : "est. cost"}</p>
        </div>
        <div>
          <p className={`font-mono text-lg ${t.flagged > 0 ? "text-risk" : "text-ink"}`}>{t.flagged}</p>
          <p className="text-ink-faint text-[11px]">flagged</p>
        </div>
      </div>

      <div className="border-t border-line pt-3 flex flex-col gap-1.5">
        <div className="flex flex-wrap gap-1.5">
          <Badge tone={t.mode === "enforce" ? "info" : "neutral"}>{t.mode === "enforce" ? "Enforced at gateway" : "Observed, not blockable"}</Badge>
          {t.liveRequests > 0 && t.liveRequests < t.requests ? (
            <Badge tone="safe">{t.liveRequests} live</Badge>
          ) : t.simulated ? (
            <Badge tone="warn">{t.mode === "enforce" ? "Demo data" : "Simulated feed"}</Badge>
          ) : (
            <Badge tone="safe">Live</Badge>
          )}
        </div>
        <p className="text-ink-faint text-[11px] leading-snug">Source: {t.feed}</p>
      </div>
    </div>
  );
}

export function AiEstate() {
  const [estate, setEstate] = useState<Estate | null>(null);
  const [failed, setFailed] = useState(false);
  const { allows } = useAuth();

  useEffect(() => {
    fetch("/api/estate")
      .then(async (r) => {
        if (!r.ok) throw new Error();
        setEstate((await r.json()).estate);
      })
      .catch(() => setFailed(true));
  }, []);

  if (failed || !estate || estate.byTool.length === 0) return null;
  const hasSimulated = estate.byTool.some((t) => t.simulated || (t.liveRequests > 0 && t.liveRequests < t.requests));

  return (
    <section className="mb-8" aria-labelledby="estate-heading">
      <div className="flex items-end justify-between gap-4 mb-3">
        <div>
          <h2 id="estate-heading" className="text-ink text-base font-medium">AI estate</h2>
          <p className="text-ink-dim text-sm">
            Every way people at the firm use AI, in one place — {estate.totals.tools} tools, {estate.totals.requests.toLocaleString()} requests.
          </p>
        </div>
        {allows("assets:read") && (
          <Link href="/assets" className="text-signal text-sm hover:underline whitespace-nowrap">Open AI registry →</Link>
        )}
      </div>

      {estate.unregistered.length > 0 && (
        <div className="border border-risk/40 bg-risk/10 rounded-lg px-4 py-3 mb-4" role="alert">
          <p className="text-ink text-sm font-medium">
            {estate.unregistered.length} AI tool{estate.unregistered.length === 1 ? " is" : "s are"} in use but not in the registry.
          </p>
          <p className="text-ink-dim text-sm">
            {estate.unregistered.map((u) => `${u.label}: ${u.requests} requests${u.people ? ` by ${u.people} people` : ""}`).join(" · ")}. Nobody has approved{" "}
            {estate.unregistered.length === 1 ? "it" : "them"}, assessed the risk, or named an owner.
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 xl:grid-cols-3 gap-4 mb-4">
        {estate.byTool.map((t) => (
          <ToolCard key={t.aiTool} t={t} />
        ))}
      </div>

      <div className={`grid gap-4 ${estate.byPerson ? "grid-cols-2" : "grid-cols-1"}`}>
        <div className="border border-line rounded-lg bg-surface p-5">
          <p className="font-mono text-xs text-ink-faint uppercase tracking-widest mb-3">Usage by project</p>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-ink-faint text-xs text-left">
                <th className="font-normal pb-2">Project</th>
                <th className="font-normal pb-2 text-right">Requests</th>
                <th className="font-normal pb-2 text-right">Cost</th>
                <th className="font-normal pb-2 text-right">Flagged</th>
                <th className="font-normal pb-2 pl-4">Tools</th>
              </tr>
            </thead>
            <tbody>
              {estate.byProject.map((p) => (
                <tr key={p.project} className="border-t border-line">
                  <td className="py-2 text-ink pr-2">{p.project}</td>
                  <td className="py-2 text-right font-mono text-ink-dim">{p.requests}</td>
                  <td className="py-2 text-right font-mono text-ink-dim">{money(p.costUsd)}</td>
                  <td className={`py-2 text-right font-mono ${p.flagged > 0 ? "text-risk" : "text-ink-dim"}`}>{p.flagged}</td>
                  <td className="py-2 pl-4 text-ink-faint text-xs">{p.tools.map(toolLabel).join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {estate.byPerson && (
          <div className="border border-line rounded-lg bg-surface p-5">
            <p className="font-mono text-xs text-ink-faint uppercase tracking-widest mb-3">Most active people</p>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-ink-faint text-xs text-left">
                  <th className="font-normal pb-2">Person</th>
                  <th className="font-normal pb-2 text-right">Requests</th>
                  <th className="font-normal pb-2 text-right">Flagged</th>
                  <th className="font-normal pb-2 pl-4">Tools used</th>
                </tr>
              </thead>
              <tbody>
                {estate.byPerson.slice(0, 6).map((p) => (
                  <tr key={p.person} className="border-t border-line">
                    <td className="py-2 text-ink pr-2 truncate max-w-[14rem]">{p.person}</td>
                    <td className="py-2 text-right font-mono text-ink-dim">{p.requests}</td>
                    <td className={`py-2 text-right font-mono ${p.flagged > 0 ? "text-risk" : "text-ink-dim"}`}>{p.flagged}</td>
                    <td className="py-2 pl-4 text-ink-faint text-xs">{p.tools.length} tool{p.tools.length === 1 ? "" : "s"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-ink-faint text-xs mt-3">
        Claude is measured at the gateway, where Clarion can also block. Other tools are read from the vendor&apos;s audit feed after the fact, so Clarion can report and flag but not stop them. Costs for observed tools are estimates at list token rates.
        {hasSimulated && " “Demo data” and “Simulated feed” mark records generated for this demo; the gateway counts as live once real requests are sent through it."}
      </p>
    </section>
  );
}
