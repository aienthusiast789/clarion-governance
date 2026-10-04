import { randomUUID } from "crypto";
import { getPool, ensureSchema } from "./pgClient";
import { HeldResponseRecord, HeldResponseStatus } from "./types";

const DEFAULT_EXPIRY_SECONDS = 24 * 60 * 60; // 24 hours — same default as approvals.ts, no reason for this to differ

function rowToHeldResponse(row: Record<string, unknown>): HeldResponseRecord {
  return {
    id: row.id as string,
    traceId: row.trace_id as string,
    clientId: row.client_id as string,
    agentId: row.agent_id as string,
    requestedBy: (row.requested_by as string) ?? null,
    originalPrompt: row.original_prompt as string,
    responseText: row.response_text as string,
    actionFlags: row.action_flags as { category: string; matchedText: string }[],
    policyId: (row.policy_id as string) ?? null,
    policyVersion: (row.policy_version as number) ?? null,
    reason: row.reason as string,
    status: row.status as HeldResponseStatus,
    requestedAt: (row.requested_at as Date).toISOString(),
    expiresAt: (row.expires_at as Date).toISOString(),
    decidedBy: (row.decided_by as string) ?? null,
    decidedAt: row.decided_at ? (row.decided_at as Date).toISOString() : null,
    decisionNote: (row.decision_note as string) ?? null,
    costUsd: row.cost_usd as number,
  };
}

export async function createHeldResponse(params: {
  traceId: string;
  clientId: string;
  agentId: string;
  requestedBy?: string;
  originalPrompt: string;
  responseText: string;
  actionFlags: { category: string; matchedText: string }[];
  policyId?: string;
  policyVersion?: number;
  reason: string;
  costUsd: number;
  expiresInSeconds?: number;
}): Promise<HeldResponseRecord> {
  await ensureSchema();
  const id = randomUUID();
  const expiresAt = new Date(Date.now() + (params.expiresInSeconds ?? DEFAULT_EXPIRY_SECONDS) * 1000).toISOString();

  const result = await getPool().query(
    `INSERT INTO held_responses (id, trace_id, client_id, agent_id, original_prompt, response_text, action_flags, policy_id, policy_version, reason, cost_usd, expires_at, requested_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [
      id,
      params.traceId,
      params.clientId,
      params.agentId,
      params.originalPrompt,
      params.responseText,
      JSON.stringify(params.actionFlags),
      params.policyId ?? null,
      params.policyVersion ?? null,
      params.reason,
      params.costUsd,
      expiresAt,
      params.requestedBy ?? null,
    ]
  );
  return rowToHeldResponse(result.rows[0]);
}

/** Same lazy-expiry pattern as approvals.ts — no background sweep needed, a pending-but-overdue record flips to expired the moment anything looks at it. */
export async function getHeldResponse(id: string): Promise<HeldResponseRecord | null> {
  await ensureSchema();
  const result = await getPool().query("SELECT * FROM held_responses WHERE id = $1", [id]);
  if (!result.rowCount || result.rowCount === 0) return null;

  const record = rowToHeldResponse(result.rows[0]);
  if (record.status === "pending" && new Date(record.expiresAt) < new Date()) {
    await getPool().query("UPDATE held_responses SET status = 'expired' WHERE id = $1 AND status = 'pending'", [id]);
    record.status = "expired";
  }
  return record;
}

export async function listPendingHeldResponses(clientId?: string): Promise<HeldResponseRecord[]> {
  await ensureSchema();
  const result = clientId
    ? await getPool().query("SELECT * FROM held_responses WHERE client_id = $1 AND status = 'pending' ORDER BY requested_at ASC", [clientId])
    : await getPool().query("SELECT * FROM held_responses WHERE status = 'pending' ORDER BY requested_at ASC");
  const records = result.rows.map(rowToHeldResponse);
  const now = new Date();
  const stillPending: HeldResponseRecord[] = [];
  for (const r of records) {
    if (new Date(r.expiresAt) < now) {
      await getPool().query("UPDATE held_responses SET status = 'expired' WHERE id = $1 AND status = 'pending'", [r.id]);
    } else {
      stillPending.push(r);
    }
  }
  return stillPending;
}

export async function countPendingHeldResponses(): Promise<number> {
  await ensureSchema();
  await listPendingHeldResponses(); // reuse the lazy-expiry sweep, same pattern as countPendingApprovals
  const result = await getPool().query("SELECT COUNT(*) FROM held_responses WHERE status = 'pending'");
  return parseInt(result.rows[0].count, 10);
}

/** Releasing hands over the already-generated response — no execution happens, there's nothing left to run. */
export async function releaseHeldResponse(id: string, decidedBy: string, note?: string): Promise<HeldResponseRecord | null> {
  const current = await getHeldResponse(id);
  if (!current || current.status !== "pending") return null; // fails safe — no re-deciding an already-resolved or expired record

  const result = await getPool().query(
    `UPDATE held_responses SET status = 'released', decided_by = $2, decided_at = now(), decision_note = $3
     WHERE id = $1 AND status = 'pending' RETURNING *`,
    [id, decidedBy, note ?? null]
  );
  return result.rowCount && result.rowCount > 0 ? rowToHeldResponse(result.rows[0]) : null;
}

/** Rejecting permanently withholds the response — the caller never receives it, though the cost was already spent regardless. */
export async function rejectHeldResponse(id: string, decidedBy: string, note?: string): Promise<HeldResponseRecord | null> {
  const current = await getHeldResponse(id);
  if (!current || current.status !== "pending") return null;

  const result = await getPool().query(
    `UPDATE held_responses SET status = 'rejected', decided_by = $2, decided_at = now(), decision_note = $3
     WHERE id = $1 AND status = 'pending' RETURNING *`,
    [id, decidedBy, note ?? null]
  );
  return result.rowCount && result.rowCount > 0 ? rowToHeldResponse(result.rows[0]) : null;
}
