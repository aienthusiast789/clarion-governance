import { ensureSchema, getPool } from "./pgClient";
import { AI_TOOLS, toolLabel } from "./connectors/catalog";
import { listAssets } from "./assets";

export interface ToolUsage {
  aiTool: string;
  label: string;
  vendor: string;
  mode: "enforce" | "observe";
  feed: string;
  requests: number;
  costUsd: number;
  flagged: number;
  people: number;
  /** Events observed for real (gateway traffic or a real feed). The rest came from simulated demo feeds. */
  liveRequests: number;
  /** true when none of this tool's events are live */
  simulated: boolean;
  registered: boolean;
  assetStatus: string | null;
}

export interface Estate {
  totals: { requests: number; costUsd: number; flagged: number; tools: number; unregistered: number };
  byTool: ToolUsage[];
  byProject: { project: string; requests: number; costUsd: number; flagged: number; tools: string[] }[];
  /** Only filled in for roles allowed to see individuals. */
  byPerson: { person: string; requests: number; costUsd: number; flagged: number; tools: string[] }[] | null;
  unregistered: { aiTool: string; label: string; requests: number; people: number }[];
}

export async function getEstate(clientId: string, includePeople: boolean): Promise<Estate> {
  await ensureSchema();
  const pool = getPool();
  const flaggedExpr = "(jsonb_array_length(flags) > 0 OR jsonb_array_length(action_flags) > 0)";

  const tools = await pool.query(
    `SELECT ai_tool, COUNT(*)::int AS requests, COALESCE(SUM(cost_usd),0)::float AS cost,
            COUNT(*) FILTER (WHERE ${flaggedExpr})::int AS flagged,
            COUNT(DISTINCT person)::int AS people, COUNT(*) FILTER (WHERE feed_mode = 'live')::int AS live
       FROM events WHERE client_id = $1 GROUP BY ai_tool ORDER BY requests DESC`,
    [clientId]
  );
  const assets = await listAssets(clientId);
  const assetByTool = new Map<string, string>();
  for (const a of assets) if (!assetByTool.has(a.aiTool) || a.status === "suspended") assetByTool.set(a.aiTool, a.status);

  const byTool: ToolUsage[] = tools.rows.map((r) => {
    const info = (AI_TOOLS as Record<string, (typeof AI_TOOLS)[keyof typeof AI_TOOLS]>)[r.ai_tool];
    return {
      aiTool: r.ai_tool,
      label: toolLabel(r.ai_tool),
      vendor: info?.vendor ?? "Unknown",
      mode: info?.mode ?? "observe",
      feed: info?.feed ?? "Unknown feed",
      requests: r.requests,
      costUsd: r.cost,
      flagged: r.flagged,
      people: r.people,
      liveRequests: r.live,
      simulated: r.live === 0,
      registered: assetByTool.has(r.ai_tool),
      assetStatus: assetByTool.get(r.ai_tool) ?? null,
    };
  });

  const projects = await pool.query(
    `SELECT project, COUNT(*)::int AS requests, COALESCE(SUM(cost_usd),0)::float AS cost,
            COUNT(*) FILTER (WHERE ${flaggedExpr})::int AS flagged, array_agg(DISTINCT ai_tool) AS tools
       FROM events WHERE client_id = $1 AND project IS NOT NULL GROUP BY project ORDER BY requests DESC`,
    [clientId]
  );

  let byPerson: Estate["byPerson"] = null;
  if (includePeople) {
    const people = await pool.query(
      `SELECT person, COUNT(*)::int AS requests, COALESCE(SUM(cost_usd),0)::float AS cost,
              COUNT(*) FILTER (WHERE ${flaggedExpr})::int AS flagged, array_agg(DISTINCT ai_tool) AS tools
         FROM events WHERE client_id = $1 AND person IS NOT NULL GROUP BY person ORDER BY requests DESC LIMIT 10`,
      [clientId]
    );
    byPerson = people.rows.map((r) => ({ person: r.person, requests: r.requests, costUsd: r.cost, flagged: r.flagged, tools: r.tools }));
  }

  const unregistered = byTool
    .filter((t) => !t.registered)
    .map((t) => ({ aiTool: t.aiTool, label: t.label, requests: t.requests, people: t.people }));

  return {
    totals: {
      requests: byTool.reduce((s, t) => s + t.requests, 0),
      costUsd: byTool.reduce((s, t) => s + t.costUsd, 0),
      flagged: byTool.reduce((s, t) => s + t.flagged, 0),
      tools: byTool.length,
      unregistered: unregistered.length,
    },
    byTool,
    byProject: projects.rows.map((r) => ({ project: r.project, requests: r.requests, costUsd: r.cost, flagged: r.flagged, tools: r.tools })),
    byPerson,
    unregistered,
  };
}
