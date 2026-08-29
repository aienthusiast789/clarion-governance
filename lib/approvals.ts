import { randomUUID, createHash } from "crypto";
import { getPool, ensureSchema } from "./pgClient";
import { ApprovalRecord, ApprovalStatus, ApprovalActionType } from "./types";

const DEFAULT_EXPIRY_SECONDS = 24 * 60 * 60; // 24 hours — a sensible MVP default, not from the spec itself

/** Deterministic hash of a request body, used to confirm a resumed request is genuinely the one that was approved — not an unrelated request paired with someone else's approved id. */
export function hashRequestBody(body: Record<string, unknown>): string {
  // approvedApprovalId itself must be excluded — it doesn't exist yet when the hash is first computed at approval-creation time, but WOULD exist on the resubmitted copy, which would otherwise make the hashes never match.
  const { approvedApprovalId: _omit, ...rest } = body;
  return createHash("sha256").update(JSON.stringify(rest)).digest("hex");
}

function rowToApproval(row: Record<string, unknown>): ApprovalRecord {
  return {
    approvalId: row.approval_id as string,
    traceId: row.trace_id as string,
    clientId: row.client_id as string,
    agentId: row.agent_id as string,
    actionType: row.action_type as ApprovalActionType,
    originalRequest: row.original_request as Record<string, unknown>,
    policyId: (row.policy_id as string) ?? null,
    policyVersion: (row.policy_version as number) ?? null,
    reason: row.reason as string,
    status: row.status as ApprovalStatus,
    requestedAt: (row.requested_at as Date).toISOString(),
    expiresAt: (row.expires_at as Date).toISOString(),
    decidedBy: (row.decided_by as string) ?? null,
    decidedAt: row.decided_at ? (row.decided_at as Date).toISOString() : null,
    decisionNote: (row.decision_note as string) ?? null,
    consumedAt: row.consumed_at ? (row.consumed_at as Date).toISOString() : null,
    executionResult: (row.execution_result as Record<string, unknown>) ?? null,
  };
}

export async function createApprovalRequest(params: {
  traceId: string;
  clientId: string;
  agentId: string;
  actionType: ApprovalActionType;
  originalRequest: Record<string, unknown>;
  policyId?: string;
  policyVersion?: number;
  reason: string;
  expiresInSeconds?: number;
}): Promise<ApprovalRecord> {
  await ensureSchema();
  const approvalId = randomUUID();
  const requestHash = hashRequestBody(params.originalRequest);
  const expiresAt = new Date(Date.now() + (params.expiresInSeconds ?? DEFAULT_EXPIRY_SECONDS) * 1000).toISOString();

  const result = await getPool().query(
    `INSERT INTO approvals (approval_id, trace_id, client_id, agent_id, action_type, original_request, original_request_hash, policy_id, policy_version, reason, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [
      approvalId,
      params.traceId,
      params.clientId,
      params.agentId,
      params.actionType,
      JSON.stringify(params.originalRequest),
      requestHash,
      params.policyId ?? null,
      params.policyVersion ?? null,
      params.reason,
      expiresAt,
    ]
  );
  return rowToApproval(result.rows[0]);
}

/**
 * Lazily transitions a pending-but-past-expiry record to 'expired' on
 * read, rather than needing a background job to sweep for expirations —
 * no new infrastructure, and the spec's "expired requests must fail
 * safely" is satisfied the moment anything actually looks at the record.
 */
export async function getApproval(approvalId: string): Promise<ApprovalRecord | null> {
  await ensureSchema();
  const result = await getPool().query("SELECT * FROM approvals WHERE approval_id = $1", [approvalId]);
  if (!result.rowCount || result.rowCount === 0) return null;

  const record = rowToApproval(result.rows[0]);
  if (record.status === "pending" && new Date(record.expiresAt) < new Date()) {
    await getPool().query("UPDATE approvals SET status = 'expired' WHERE approval_id = $1 AND status = 'pending'", [approvalId]);
    record.status = "expired";
  }
  return record;
}

export async function listPendingApprovals(clientId?: string): Promise<ApprovalRecord[]> {
  await ensureSchema();
  const result = clientId
    ? await getPool().query("SELECT * FROM approvals WHERE client_id = $1 AND status = 'pending' ORDER BY requested_at ASC", [clientId])
    : await getPool().query("SELECT * FROM approvals WHERE status = 'pending' ORDER BY requested_at ASC");
  const records = result.rows.map(rowToApproval);
  // Apply the same lazy-expiry check across the whole list, not just single lookups
  const now = new Date();
  const stillPending: ApprovalRecord[] = [];
  for (const r of records) {
    if (new Date(r.expiresAt) < now) {
      await getPool().query("UPDATE approvals SET status = 'expired' WHERE approval_id = $1 AND status = 'pending'", [r.approvalId]);
    } else {
      stillPending.push(r);
    }
  }
  return stillPending;
}

/** Rejects a pending approval. Fails safe: refuses on anything but a genuinely pending record (no re-deciding an already-decided or expired one). */
export async function rejectApproval(approvalId: string, decidedBy: string, note?: string): Promise<ApprovalRecord | null> {
  const current = await getApproval(approvalId);
  if (!current || current.status !== "pending") return null;

  const result = await getPool().query(
    `UPDATE approvals SET status = 'rejected', decided_by = $2, decided_at = now(), decision_note = $3
     WHERE approval_id = $1 AND status = 'pending' RETURNING *`,
    [approvalId, decidedBy, note ?? null]
  );
  return result.rowCount && result.rowCount > 0 ? rowToApproval(result.rows[0]) : null;
}

/**
 * Marks a pending approval as approved AND consumed in one step — this is
 * what makes it single-use. Does NOT execute anything itself (see the
 * module doc comment for why); the caller (an API route) is responsible
 * for actually resuming execution afterward and calling
 * storeExecutionResult with the outcome.
 */
export async function approveAndConsume(approvalId: string, decidedBy: string, note?: string): Promise<ApprovalRecord | null> {
  const current = await getApproval(approvalId);
  if (!current || current.status !== "pending") return null;

  const result = await getPool().query(
    `UPDATE approvals SET status = 'approved', decided_by = $2, decided_at = now(), decision_note = $3, consumed_at = now()
     WHERE approval_id = $1 AND status = 'pending' RETURNING *`,
    [approvalId, decidedBy, note ?? null]
  );
  return result.rowCount && result.rowCount > 0 ? rowToApproval(result.rows[0]) : null;
}

export async function storeExecutionResult(approvalId: string, result: Record<string, unknown>): Promise<void> {
  await getPool().query("UPDATE approvals SET execution_result = $2 WHERE approval_id = $1", [approvalId, JSON.stringify(result)]);
}
