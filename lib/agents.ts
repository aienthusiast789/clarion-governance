import { getPool, ensureSchema } from "./pgClient";
import { AgentRecord, AgentStatus, AgentEnvironment } from "./types";

/**
 * Agent registry. resolveOrRegisterAgent is the function every integration
 * calls right after auth — it looks up the agent by (clientId, agentId),
 * and if this is the first time this agentId has been seen for this
 * client, auto-registers it with safe defaults rather than rejecting the
 * request. This matches the "fall open for zero-config" convention used
 * everywhere else in this project (the demo-client auth fallback, the
 * admin-key fallback) — Phase 1 is about RESOLVING and RECORDING identity,
 * not enforcing it. Enforcement (blocking unknown/suspended agents,
 * allowlists, budget limits) is explicitly the Policy Engine's job,
 * Phase 2 — see the spec's own stage separation (IDENTITY, then POLICY).
 */

function rowToAgent(row: Record<string, unknown>): AgentRecord {
  return {
    agentId: row.agent_id as string,
    clientId: row.client_id as string,
    name: row.name as string,
    ownerId: (row.owner_id as string) ?? null,
    environment: row.environment as AgentEnvironment,
    status: row.status as AgentStatus,
    modelAllowlist: (row.model_allowlist as string[]) ?? null,
    toolAllowlist: (row.tool_allowlist as string[]) ?? null,
    dataScopes: (row.data_scopes as string[]) ?? null,
    canSpawn: row.can_spawn as boolean,
    budgetLimitUsd: (row.budget_limit_usd as number) ?? null,
    createdAt: (row.created_at as Date).toISOString(),
    updatedAt: (row.updated_at as Date).toISOString(),
  };
}

export async function resolveOrRegisterAgent(clientId: string, agentId: string): Promise<AgentRecord> {
  await ensureSchema();
  const pool = getPool();

  const existing = await pool.query("SELECT * FROM agents WHERE client_id = $1 AND agent_id = $2", [clientId, agentId]);
  if (existing.rowCount && existing.rowCount > 0) {
    return rowToAgent(existing.rows[0]);
  }

  // First time this agentId has been seen for this client — auto-register
  // with safe defaults. can_spawn defaults to false per the spec's own
  // business rule ("Agent spawning is denied by default unless explicitly
  // enabled") — the one default here that already reflects a real rule
  // from the spec, even though Phase 1 doesn't enforce it yet.
  const inserted = await pool.query(
    `INSERT INTO agents (agent_id, client_id, name, environment, status, can_spawn)
     VALUES ($1, $2, $3, 'production', 'active', false)
     ON CONFLICT (client_id, agent_id) DO UPDATE SET agent_id = agents.agent_id
     RETURNING *`,
    [agentId, clientId, agentId]
  );
  return rowToAgent(inserted.rows[0]);
}

export async function listAgents(clientId: string): Promise<AgentRecord[]> {
  await ensureSchema();
  const result = await getPool().query("SELECT * FROM agents WHERE client_id = $1 ORDER BY created_at DESC", [clientId]);
  return result.rows.map(rowToAgent);
}

export async function getAgent(clientId: string, agentId: string): Promise<AgentRecord | null> {
  await ensureSchema();
  const result = await getPool().query("SELECT * FROM agents WHERE client_id = $1 AND agent_id = $2", [clientId, agentId]);
  return result.rowCount && result.rowCount > 0 ? rowToAgent(result.rows[0]) : null;
}

export interface AgentUpdate {
  name?: string;
  ownerId?: string | null;
  environment?: AgentEnvironment;
  status?: AgentStatus;
  modelAllowlist?: string[] | null;
  toolAllowlist?: string[] | null;
  dataScopes?: string[] | null;
  canSpawn?: boolean;
  budgetLimitUsd?: number | null;
}

/** Returns null if the agent doesn't exist — callers should treat that as 404, not silently create one via an update. */
export async function updateAgent(clientId: string, agentId: string, update: AgentUpdate): Promise<AgentRecord | null> {
  await ensureSchema();
  const existing = await getAgent(clientId, agentId);
  if (!existing) return null;

  const merged = { ...existing, ...update };
  const result = await getPool().query(
    `UPDATE agents SET
       name = $3, owner_id = $4, environment = $5, status = $6,
       model_allowlist = $7, tool_allowlist = $8, data_scopes = $9,
       can_spawn = $10, budget_limit_usd = $11, updated_at = now()
     WHERE client_id = $1 AND agent_id = $2
     RETURNING *`,
    [
      clientId,
      agentId,
      merged.name,
      merged.ownerId,
      merged.environment,
      merged.status,
      merged.modelAllowlist ? JSON.stringify(merged.modelAllowlist) : null,
      merged.toolAllowlist ? JSON.stringify(merged.toolAllowlist) : null,
      merged.dataScopes ? JSON.stringify(merged.dataScopes) : null,
      merged.canSpawn,
      merged.budgetLimitUsd,
    ]
  );
  return rowToAgent(result.rows[0]);
}
