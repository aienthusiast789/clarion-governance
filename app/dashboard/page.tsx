"use client";

import { useEffect, useState, Fragment } from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from "recharts";
import { PipelineEvent } from "@/lib/types";
import { StatCard } from "@/components/StatCard";
import { Badge, tierTone } from "@/components/Badge";
import { MODEL_CONFIG, calculateCostWithCache } from "@/lib/pricing";
import { FLAG_LABELS } from "@/lib/dlp";
import { useAdminKey } from "@/lib/useAdminKey";
import { AdminKeyInput } from "@/components/AdminKeyInput";
import { HeadlineSummary } from "@/components/HeadlineSummary";
import { AiEstate } from "@/components/AiEstate";
import { toolLabel } from "@/lib/connectors/catalog";

interface Stats {
  totalRequests: number;
  totalTokens: number;
  totalCost: number;
  flaggedCount: number;
  actionFlaggedCount: number;
  blockedSpawnCount: number;
  clarityTriggered: number;
  byTier: Record<string, { count: number; cost: number }>;
  byAgent: Record<string, { count: number; cost: number; flags: number }>;
}

const TIER_COLORS: Record<string, string> = { haiku: "#3ECF8E", sonnet: "#3ABFF8", opus: "#F5A623" };

export default function Dashboard() {
  const [events, setEvents] = useState<PipelineEvent[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [authRequired, setAuthRequired] = useState(false);
  const { adminKey, setAdminKey, adminHeaders } = useAdminKey();

  useEffect(() => {
    // Events contain prompts and responses, so /api/events requires the
    // admin key. Re-runs when the key is entered or changed.
    fetch("/api/events", { headers: adminHeaders })
      .then(async (r) => {
        if (r.status === 401) {
          setAuthRequired(true);
          return;
        }
        const data = await r.json();
        setAuthRequired(false);
        setEvents(data.events);
        setStats(data.stats);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
    // Separate, non-admin-gated endpoint — see app/api/approvals/count/route.ts for why this one deliberately isn't behind the same admin gate as the full approval list.
    fetch("/api/approvals/count")
      .then((r) => r.json())
      .then((data) => setPendingApprovals(data.count ?? 0))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminKey]);

  const tierData = stats
    ? Object.entries(stats.byTier).map(([tier, v]) => ({
        tier: MODEL_CONFIG[tier as keyof typeof MODEL_CONFIG]?.label ?? tier,
        key: tier,
        cost: Number(v.cost.toFixed(4)),
        count: v.count,
      }))
    : [];

  if (loading) {
    return <div className="max-w-6xl mx-auto px-6 py-10 text-ink-dim text-sm">Loading…</div>;
  }

  if (authRequired) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-10">
        <h1 className="text-ink text-lg font-medium mb-1">Dashboard</h1>
        <p className="text-ink-dim text-sm mb-6">
          This view shows prompts and responses across all clients, so it requires the admin key.
        </p>
        <AdminKeyInput adminKey={adminKey} setAdminKey={setAdminKey} />
      </div>
    );
  }

  if (!stats || stats.totalRequests === 0) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-10">
        <div className="border border-dashed border-line rounded-lg p-16 text-center">
          <p className="text-ink-dim text-sm mb-1">No events yet.</p>
          <p className="text-ink-faint text-xs">
            Send a few requests from the{" "}
            <a href="/playground" className="text-signal hover:underline">
              playground
            </a>{" "}
            to populate this dashboard.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-6 py-10">
      <h1 className="text-ink text-lg font-medium mb-1">Dashboard</h1>
      <p className="text-ink-dim text-sm mb-6">Aggregate usage, cost, and risk across all logged requests.</p>

      <HeadlineSummary
        totalRequests={stats.totalRequests}
        totalCost={stats.totalCost}
        sensitiveFlagged={stats.flaggedCount}
        riskyActions={stats.actionFlaggedCount}
        spawnsBlocked={stats.blockedSpawnCount}
        pendingApprovals={pendingApprovals}
      />

      <AiEstate />

      <div className="grid grid-cols-4 gap-4 mb-4">
        <StatCard label="Requests" value={stats.totalRequests.toString()} />
        <StatCard label="Total tokens" value={stats.totalTokens.toLocaleString()} />
        <StatCard label="Total cost" value={`$${stats.totalCost.toFixed(4)}`} accent="signal" />
        <StatCard
          label="Clarity triggered"
          value={stats.clarityTriggered.toString()}
          sublabel="tokens saved by not guessing"
          accent="warn"
        />
      </div>
      <div className="grid grid-cols-4 gap-4 mb-8">
        <StatCard
          label="DLP flagged"
          value={stats.flaggedCount.toString()}
          sublabel={`${((stats.flaggedCount / stats.totalRequests) * 100).toFixed(0)}% of requests`}
          accent="risk"
        />
        <StatCard
          label="Risky actions flagged"
          value={stats.actionFlaggedCount.toString()}
          sublabel="deletions, force-pushes, drops"
          accent="risk"
        />
        <StatCard
          label="Subagent spawns blocked"
          value={stats.blockedSpawnCount.toString()}
          sublabel="depth/budget/concurrency caps"
          accent="warn"
        />
        <StatCard
          label="Pending approvals"
          value={pendingApprovals.toString()}
          sublabel={pendingApprovals > 0 ? "awaiting a human decision" : "nothing waiting right now"}
          accent={pendingApprovals > 0 ? "warn" : "safe"}
        />
      </div>

      <div className="grid grid-cols-2 gap-4 mb-8">
        <div className="border border-line rounded-lg bg-surface p-5">
          <p className="font-mono text-xs text-ink-faint uppercase tracking-widest mb-4">Cost by model tier</p>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={tierData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#252B33" vertical={false} />
              <XAxis dataKey="tier" tick={{ fill: "#8B93A1", fontSize: 12 }} axisLine={{ stroke: "#252B33" }} />
              <YAxis tick={{ fill: "#8B93A1", fontSize: 12 }} axisLine={{ stroke: "#252B33" }} />
              <Tooltip
                contentStyle={{ background: "#191E25", border: "1px solid #333B45", borderRadius: 6, fontSize: 12 }}
                labelStyle={{ color: "#E6E9ED" }}
              />
              <Bar dataKey="cost" radius={[4, 4, 0, 0]}>
                {tierData.map((d) => (
                  <Cell key={d.key} fill={TIER_COLORS[d.key] ?? "#7C6FF0"} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="border border-line rounded-lg bg-surface p-5">
          <p className="font-mono text-xs text-ink-faint uppercase tracking-widest mb-4">Requests by agent</p>
          <div className="space-y-2">
            {Object.entries(stats.byAgent).map(([agent, v]) => (
              <div key={agent} className="flex items-center justify-between text-sm border-b border-line pb-2">
                <span className="font-mono text-ink">{agent}</span>
                <div className="flex items-center gap-4">
                  <span className="text-ink-dim text-xs">{v.count} req</span>
                  <span className="text-ink-dim text-xs font-mono">${v.cost.toFixed(4)}</span>
                  {v.flags > 0 && <Badge tone="risk">{v.flags} flagged</Badge>}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="border border-line rounded-lg bg-surface overflow-hidden">
        <p className="font-mono text-xs text-ink-faint uppercase tracking-widest px-5 pt-5 pb-3">
          Recent requests
        </p>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-y border-line text-ink-faint text-xs font-mono uppercase tracking-wide">
              <th className="text-left px-5 py-2 font-medium w-6"></th>
              <th className="text-left px-5 py-2 font-medium">Time</th>
              <th className="text-left px-5 py-2 font-medium">Agent</th>
              <th className="text-left px-5 py-2 font-medium">Model</th>
              <th className="text-left px-5 py-2 font-medium">Input / Output</th>
              <th className="text-left px-5 py-2 font-medium">Cost</th>
              <th className="text-left px-5 py-2 font-medium">Flags</th>
            </tr>
          </thead>
          <tbody>
            {events.slice(0, 20).map((e) => {
              const isExpanded = expandedId === e.id;
              const breakdown = e.cache
                ? calculateCostWithCache(e.router.tier, e.cache.freshInputTokens, e.cache.cacheWriteTokens, e.cache.cacheReadTokens, e.outputTokens)
                : null;
              return (
                <Fragment key={e.id}>
                  <tr
                    onClick={() => setExpandedId(isExpanded ? null : e.id)}
                    className="border-b border-line last:border-0 cursor-pointer hover:bg-elevated transition-colors"
                  >
                    <td className="px-5 py-2.5 text-ink-faint text-xs">{isExpanded ? "▾" : "▸"}</td>
                    <td className="px-5 py-2.5 text-ink-faint text-xs font-mono">
                      {new Date(e.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="px-5 py-2.5 text-ink font-mono text-xs">{e.agentId}</td>
                    <td className="px-5 py-2.5">
                      {e.aiTool && e.aiTool !== "claude" ? (
                        <Badge tone="neutral">{toolLabel(e.aiTool)}</Badge>
                      ) : (
                        <Badge tone={tierTone(e.router.tier)}>{MODEL_CONFIG[e.router.tier].label}</Badge>
                      )}
                    </td>
                    <td className="px-5 py-2.5 text-ink-dim text-xs font-mono">
                      {e.inputTokens.toLocaleString()} in / {e.outputTokens.toLocaleString()} out
                    </td>
                    <td className="px-5 py-2.5 text-ink-dim text-xs font-mono">${e.costUsd.toFixed(6)}</td>
                    <td className="px-5 py-2.5">
                      {e.flags.length > 0 ? (
                        <div className="flex gap-1 flex-wrap">
                          {e.flags.map((f, i) => (
                            <Badge key={i} tone="risk">
                              {FLAG_LABELS[f.category]}
                            </Badge>
                          ))}
                        </div>
                      ) : (
                        <span className="text-ink-faint text-xs">—</span>
                      )}
                    </td>
                  </tr>
                  {isExpanded && (
                    <tr className="bg-elevated border-b border-line">
                      <td colSpan={7} className="px-5 py-4">
                        <div className="grid grid-cols-4 gap-6 font-mono text-xs">
                          {breakdown ? (
                            <>
                              <div>
                                <p className="text-ink-faint uppercase tracking-wide mb-1">Fresh input</p>
                                <p className="text-ink">{e.cache!.freshInputTokens.toLocaleString()} tok — ${breakdown.freshInputCost.toFixed(6)}</p>
                              </div>
                              <div>
                                <p className="text-ink-faint uppercase tracking-wide mb-1">Cache write (1.25x)</p>
                                <p className="text-ink">{e.cache!.cacheWriteTokens.toLocaleString()} tok — ${breakdown.cacheWriteCost.toFixed(6)}</p>
                              </div>
                              <div>
                                <p className="text-ink-faint uppercase tracking-wide mb-1">Cache read (0.1x)</p>
                                <p className="text-safe">{e.cache!.cacheReadTokens.toLocaleString()} tok — ${breakdown.cacheReadCost.toFixed(6)}</p>
                              </div>
                              <div>
                                <p className="text-ink-faint uppercase tracking-wide mb-1">Output</p>
                                <p className="text-ink">{e.outputTokens.toLocaleString()} tok — ${breakdown.outputCost.toFixed(6)}</p>
                              </div>
                            </>
                          ) : (
                            <>
                              <div>
                                <p className="text-ink-faint uppercase tracking-wide mb-1">Input</p>
                                <p className="text-ink">{e.inputTokens.toLocaleString()} tok</p>
                              </div>
                              <div>
                                <p className="text-ink-faint uppercase tracking-wide mb-1">Output</p>
                                <p className="text-ink">{e.outputTokens.toLocaleString()} tok</p>
                              </div>
                              <div className="col-span-2">
                                <p className="text-ink-faint uppercase tracking-wide mb-1">Caching</p>
                                <p className="text-ink-faint">Not used on this request</p>
                              </div>
                            </>
                          )}
                          {e.sessionActiveSeconds !== undefined && (
                            <div>
                              <p className="text-ink-faint uppercase tracking-wide mb-1">Session runtime</p>
                              <p className="text-ink">{e.sessionActiveSeconds.toLocaleString()}s — ${(e.sessionRuntimeCostUsd ?? 0).toFixed(6)}</p>
                            </div>
                          )}
                          {e.speed && (
                            <div>
                              <p className="text-ink-faint uppercase tracking-wide mb-1">Speed</p>
                              <p className="text-ink">{e.speed}</p>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
