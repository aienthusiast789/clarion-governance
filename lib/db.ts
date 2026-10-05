import { PipelineEvent } from "./types";
import { getPool, ensureSchema } from "./pgClient";
import { countBlockedSpawns } from "./blockedSpawns";
import { countClarityBlocks } from "./clarityBlocks";

/**
 * Real Postgres storage, replacing the flat JSON file this project started
 * with — that file silently broke under concurrent writes (two requests
 * writing the same file at once can lose one write entirely) and can't
 * survive a serverless deployment's read-only filesystem at all. Same
 * three functions as before, now async because real SQL queries are async
 * — every call site was updated to await these (see the route handlers,
 * lib/subagentGovernor.ts, the Copilot connector, and the MCP server).
 */

function rowToEvent(row: Record<string, unknown>): PipelineEvent {
  return {
    id: row.id as string,
    timestamp: (row.timestamp as Date).toISOString(),
    clientId: row.client_id as string,
    agentId: row.agent_id as string,
    source: row.source as PipelineEvent["source"],
    aiTool: (row.ai_tool as string) ?? "claude",
    project: (row.project as string) ?? undefined,
    person: (row.person as string) ?? undefined,
    feedMode: ((row.feed_mode as string) ?? "live") as "live" | "simulated",
    originalPrompt: row.original_prompt as string,
    optimizedPrompt: row.optimized_prompt as string,
    clarity: row.clarity as PipelineEvent["clarity"],
    router: row.router as PipelineEvent["router"],
    response: row.response as string,
    inputTokens: row.input_tokens as number,
    outputTokens: row.output_tokens as number,
    costUsd: row.cost_usd as number,
    flags: row.flags as PipelineEvent["flags"],
    actionFlags: row.action_flags as PipelineEvent["actionFlags"],
    mocked: row.mocked as boolean,
    latencyMs: row.latency_ms as number,
    cache: (row.cache as PipelineEvent["cache"]) ?? undefined,
    referenceContentPreview: (row.reference_content_preview as string) ?? undefined,
    subagent: (row.subagent as PipelineEvent["subagent"]) ?? undefined,
  };
}

export async function addEvent(event: PipelineEvent): Promise<void> {
  await ensureSchema();
  const pool = getPool();
  await pool.query(
    `INSERT INTO events (
      id, timestamp, client_id, agent_id, source, original_prompt, optimized_prompt,
      clarity, router, response, input_tokens, output_tokens, cost_usd,
      flags, action_flags, mocked, latency_ms, cache, reference_content_preview, subagent,
      ai_tool, project, person, feed_mode
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)`,
    [
      event.id,
      event.timestamp,
      event.clientId,
      event.agentId,
      event.source,
      event.originalPrompt,
      event.optimizedPrompt,
      JSON.stringify(event.clarity),
      JSON.stringify(event.router),
      event.response,
      event.inputTokens,
      event.outputTokens,
      event.costUsd,
      JSON.stringify(event.flags),
      JSON.stringify(event.actionFlags),
      event.mocked,
      event.latencyMs,
      event.cache ? JSON.stringify(event.cache) : null,
      event.referenceContentPreview ?? null,
      event.subagent ? JSON.stringify(event.subagent) : null,
      event.aiTool ?? "claude",
      event.project ?? null,
      event.person ?? null,
      event.feedMode ?? "live",
    ]
  );
}

export async function getEvents(clientId?: string): Promise<PipelineEvent[]> {
  await ensureSchema();
  const pool = getPool();
  const result = clientId
    ? await pool.query("SELECT * FROM events WHERE client_id = $1 ORDER BY timestamp DESC LIMIT 500", [clientId])
    : await pool.query("SELECT * FROM events ORDER BY timestamp DESC LIMIT 500");
  return result.rows.map(rowToEvent);
}

export async function getStats(clientId?: string) {
  const events = await getEvents(clientId);
  const totalTokens = events.reduce((s, e) => s + e.inputTokens + e.outputTokens, 0);
  const totalCost = events.reduce((s, e) => s + e.costUsd, 0);
  const flaggedCount = events.filter((e) => e.flags.length > 0).length;
  const actionFlaggedCount = events.filter((e) => (e.actionFlags?.length ?? 0) > 0).length;
  // This used to be `events.filter((e) => e.subagent?.blocked).length`,
  // which could never be anything but 0 — a blocked spawn never reaches
  // addEvent() (see app/api/process/route.ts), so it never existed in the
  // `events` table to filter for. Fixed to query the dedicated table that
  // actually records blocks (lib/blockedSpawns.ts).
  const blockedSpawnCount = await countBlockedSpawns(clientId);
  // Same fix as blockedSpawnCount above: this used to be
  // `events.filter((e) => e.clarity.ambiguous).length`, which could never
  // be anything but 0 for the identical structural reason — a clarity
  // block never reaches addEvent() (see app/api/process/route.ts), so it
  // never existed in the `events` table to filter for.
  const clarityTriggered = await countClarityBlocks(clientId);

  // Model tiers and per-agent routing are properties of traffic Clarion routed itself (the gateway).
  // Observed feeds (Copilot, ChatGPT, ...) carry only an estimated tier, so they stay out of these two views;
  // they are broken out by tool in lib/estate.ts instead.
  const routed = events.filter((e) => !e.aiTool || e.aiTool === "claude");
  const byTier: Record<string, { count: number; cost: number }> = {};
  for (const e of routed) {
    const tier = e.router.tier;
    if (!byTier[tier]) byTier[tier] = { count: 0, cost: 0 };
    byTier[tier].count += 1;
    byTier[tier].cost += e.costUsd;
  }

  const byAgent: Record<string, { count: number; cost: number; flags: number }> = {};
  for (const e of routed) {
    if (!byAgent[e.agentId]) byAgent[e.agentId] = { count: 0, cost: 0, flags: 0 };
    byAgent[e.agentId].count += 1;
    byAgent[e.agentId].cost += e.costUsd;
    byAgent[e.agentId].flags += e.flags.length > 0 ? 1 : 0;
  }

  return {
    totalRequests: events.length,
    totalTokens,
    totalCost,
    flaggedCount,
    actionFlaggedCount,
    blockedSpawnCount,
    clarityTriggered,
    byTier,
    byAgent,
  };
}
