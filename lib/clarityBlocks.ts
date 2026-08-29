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
  traceId: string | null;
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
  traceId?: string;
}): Promise<void> {
  await ensureSchema();
  await getPool().query(
    `INSERT INTO clarity_blocks (id, timestamp, client_id, agent_id, prompt, reason, question, trace_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [randomUUID(), new Date().toISOString(), params.clientId, params.agentId, params.prompt, params.reason, params.question ?? null, params.traceId ?? null]
  );
}

function rowToClarityBlock(row: Record<string, unknown>): ClarityBlockRecord {
  return {
    id: row.id as string,
    timestamp: (row.timestamp as Date).toISOString(),
    clientId: row.client_id as string,
    agentId: row.agent_id as string,
    prompt: row.prompt as string,
    reason: row.reason as string,
    question: (row.question as string) ?? null,
    traceId: (row.trace_id as string) ?? null,
  };
}

export async function getClarityBlocks(clientId?: string): Promise<ClarityBlockRecord[]> {
  await ensureSchema();
  const result = clientId
    ? await getPool().query("SELECT * FROM clarity_blocks WHERE client_id = $1 ORDER BY timestamp DESC LIMIT 500", [clientId])
    : await getPool().query("SELECT * FROM clarity_blocks ORDER BY timestamp DESC LIMIT 500");
  return result.rows.map(rowToClarityBlock);
}

/** Phase 5: correlation lookup for the Trace Explorer's per-event detail view. */
export async function getClarityBlockByTraceId(traceId: string): Promise<ClarityBlockRecord | null> {
  await ensureSchema();
  const result = await getPool().query("SELECT * FROM clarity_blocks WHERE trace_id = $1 LIMIT 1", [traceId]);
  return result.rowCount && result.rowCount > 0 ? rowToClarityBlock(result.rows[0]) : null;
}

export async function countClarityBlocks(clientId?: string): Promise<number> {
  await ensureSchema();
  const result = clientId
    ? await getPool().query("SELECT COUNT(*) FROM clarity_blocks WHERE client_id = $1", [clientId])
    : await getPool().query("SELECT COUNT(*) FROM clarity_blocks");
  return parseInt(result.rows[0].count, 10);
}
