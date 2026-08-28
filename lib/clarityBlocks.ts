import { randomUUID } from "crypto";
import { getPool, ensureSchema } from "./pgClient";

export interface ClarityBlockRecord {
  id: string;
  timestamp: string;
  clientId: string;
  agentId: string;
  prompt: string;
  reason: string;
  question: string | null;
}

/**
 * Records a request blocked by the clarity check. Called from
 * app/api/process/route.ts right before it returns "clarification_needed"
 * — this is the fix for the same class of bug already found and fixed
 * once for blocked subagent spawns: a request stopped by the clarity
 * check never reaches addEvent() (see the early return in the route), so
 * it was never being recorded anywhere at all, and the dashboard's
 * "clarity triggered" stat was structurally guaranteed to read 0 no
 * matter how many requests were actually blocked.
 */
export async function addClarityBlock(params: {
  clientId: string;
  agentId: string;
  prompt: string;
  reason: string;
  question: string | undefined;
}): Promise<void> {
  await ensureSchema();
  await getPool().query(
    `INSERT INTO clarity_blocks (id, timestamp, client_id, agent_id, prompt, reason, question)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [randomUUID(), new Date().toISOString(), params.clientId, params.agentId, params.prompt, params.reason, params.question ?? null]
  );
}

export async function getClarityBlocks(clientId?: string): Promise<ClarityBlockRecord[]> {
  await ensureSchema();
  const result = clientId
    ? await getPool().query("SELECT * FROM clarity_blocks WHERE client_id = $1 ORDER BY timestamp DESC LIMIT 500", [clientId])
    : await getPool().query("SELECT * FROM clarity_blocks ORDER BY timestamp DESC LIMIT 500");
  return result.rows.map((row) => ({
    id: row.id,
    timestamp: (row.timestamp as Date).toISOString(),
    clientId: row.client_id,
    agentId: row.agent_id,
    prompt: row.prompt,
    reason: row.reason,
    question: row.question,
  }));
}

export async function countClarityBlocks(clientId?: string): Promise<number> {
  await ensureSchema();
  const result = clientId
    ? await getPool().query("SELECT COUNT(*) FROM clarity_blocks WHERE client_id = $1", [clientId])
    : await getPool().query("SELECT COUNT(*) FROM clarity_blocks");
  return parseInt(result.rows[0].count, 10);
}
