import { randomUUID } from "crypto";
import { getPool, ensureSchema } from "./pgClient";
import { SubagentInfo } from "./types";

export interface BlockedSpawnRecord {
  id: string;
  timestamp: string;
  clientId: string;
  agentId: string;
  rootRequestId: string;
  depth: number;
  blockReason: string;
  treeSpendSoFarUsd: number;
}

/**
 * Records a blocked spawn attempt. Called from app/api/process/route.ts
 * right before it returns the "spawn_blocked" response — this is the fix
 * for a real bug: blocked spawns were never written anywhere at all (the
 * route returns before reaching addEvent()), so the dashboard's "subagent
 * spawns blocked" stat was filtering a table that could structurally
 * never contain a blocked entry, and always read zero regardless of how
 * many spawns actually got blocked.
 */
export async function addBlockedSpawn(params: {
  clientId: string;
  agentId: string;
  info: SubagentInfo;
}): Promise<void> {
  await ensureSchema();
  await getPool().query(
    `INSERT INTO blocked_spawns (id, timestamp, client_id, agent_id, root_request_id, depth, block_reason, tree_spend_so_far_usd)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      randomUUID(),
      new Date().toISOString(),
      params.clientId,
      params.agentId,
      params.info.rootRequestId,
      params.info.depth,
      params.info.blockReason ?? "unknown",
      params.info.treeSpendSoFarUsd,
    ]
  );
}

export async function getBlockedSpawns(clientId?: string): Promise<BlockedSpawnRecord[]> {
  await ensureSchema();
  const result = clientId
    ? await getPool().query("SELECT * FROM blocked_spawns WHERE client_id = $1 ORDER BY timestamp DESC LIMIT 500", [clientId])
    : await getPool().query("SELECT * FROM blocked_spawns ORDER BY timestamp DESC LIMIT 500");
  return result.rows.map((row) => ({
    id: row.id,
    timestamp: (row.timestamp as Date).toISOString(),
    clientId: row.client_id,
    agentId: row.agent_id,
    rootRequestId: row.root_request_id,
    depth: row.depth,
    blockReason: row.block_reason,
    treeSpendSoFarUsd: row.tree_spend_so_far_usd,
  }));
}

export async function countBlockedSpawns(clientId?: string): Promise<number> {
  await ensureSchema();
  const result = clientId
    ? await getPool().query("SELECT COUNT(*) FROM blocked_spawns WHERE client_id = $1", [clientId])
    : await getPool().query("SELECT COUNT(*) FROM blocked_spawns");
  return parseInt(result.rows[0].count, 10);
}
