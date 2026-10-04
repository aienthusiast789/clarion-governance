import { createHash, randomUUID } from "crypto";
import { getPool, ensureSchema } from "./pgClient";

/**
 * Tamper-evident log of what HUMANS did to the governance system itself:
 * logins, role changes, key and policy changes, approval decisions,
 * retention purges. (governance_events records what AGENTS did.)
 *
 * Every row stores the hash of the row before it and its own hash over all
 * of its fields. Editing, deleting or reordering any row breaks every hash
 * after it, which verifyAuditChain() detects. A database trigger also
 * refuses UPDATE and DELETE outright, so tampering requires someone with
 * superuser rights — and leaves the chain broken even then.
 */

export type AuditActorType = "user" | "admin_key" | "system" | "anonymous";

export interface AuditEntryInput {
  clientId?: string | null;
  actorType: AuditActorType;
  actorId: string;
  actorRole?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  details?: Record<string, unknown>;
}

export interface AuditEntry {
  seq: number;
  id: string;
  ts: string;
  clientId: string | null;
  actorType: AuditActorType;
  actorId: string;
  actorRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  details: Record<string, unknown> | null;
  prevHash: string;
  hash: string;
}

const GENESIS_HASH = "0".repeat(64);
const CHAIN_LOCK_KEY = 727274;

/** JSON with sorted keys, so the same data always hashes the same — JSONB does not preserve key order. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return "[" + value.map(stableStringify).join(",") + "]";
  const obj = value as Record<string, unknown>;
  return (
    "{" +
    Object.keys(obj)
      .sort()
      .map((k) => JSON.stringify(k) + ":" + stableStringify(obj[k]))
      .join(",") +
    "}"
  );
}

function computeHash(prevHash: string, f: Omit<AuditEntry, "seq" | "prevHash" | "hash">): string {
  const canonical = JSON.stringify([
    prevHash,
    f.id,
    f.ts,
    f.clientId,
    f.actorType,
    f.actorId,
    f.actorRole,
    f.action,
    f.targetType,
    f.targetId,
    stableStringify(f.details),
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}

function rowToEntry(row: Record<string, unknown>): AuditEntry {
  return {
    seq: Number(row.seq),
    id: row.id as string,
    ts: (row.ts as Date).toISOString(),
    clientId: (row.client_id as string) ?? null,
    actorType: row.actor_type as AuditActorType,
    actorId: row.actor_id as string,
    actorRole: (row.actor_role as string) ?? null,
    action: row.action as string,
    targetType: (row.target_type as string) ?? null,
    targetId: (row.target_id as string) ?? null,
    details: (row.details as Record<string, unknown>) ?? null,
    prevHash: row.prev_hash as string,
    hash: row.hash as string,
  };
}

export async function recordAudit(input: AuditEntryInput): Promise<AuditEntry> {
  await ensureSchema();
  const fields = {
    id: randomUUID(),
    ts: new Date().toISOString(),
    clientId: input.clientId ?? null,
    actorType: input.actorType,
    actorId: input.actorId,
    actorRole: input.actorRole ?? null,
    action: input.action,
    targetType: input.targetType ?? null,
    targetId: input.targetId ?? null,
    details: input.details ?? null,
  };

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    // One writer at a time, so two concurrent writes can't both chain onto
    // the same previous row and fork the chain.
    await client.query("SELECT pg_advisory_xact_lock($1)", [CHAIN_LOCK_KEY]);
    const last = await client.query("SELECT hash FROM audit_log ORDER BY seq DESC LIMIT 1");
    const prevHash: string = last.rows.length ? (last.rows[0].hash as string) : GENESIS_HASH;
    const hash = computeHash(prevHash, fields);

    const inserted = await client.query(
      `INSERT INTO audit_log (id, ts, client_id, actor_type, actor_id, actor_role, action, target_type, target_id, details, prev_hash, hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [
        fields.id,
        fields.ts,
        fields.clientId,
        fields.actorType,
        fields.actorId,
        fields.actorRole,
        fields.action,
        fields.targetType,
        fields.targetId,
        fields.details ? JSON.stringify(fields.details) : null,
        prevHash,
        hash,
      ]
    );
    await client.query("COMMIT");
    return rowToEntry(inserted.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function listAudit(params: { limit?: number; clientId?: string | null } = {}): Promise<AuditEntry[]> {
  await ensureSchema();
  const limit = Math.min(Math.max(params.limit ?? 200, 1), 5000);
  const result = params.clientId
    ? await getPool().query("SELECT * FROM audit_log WHERE client_id = $1 ORDER BY seq DESC LIMIT $2", [
        params.clientId,
        limit,
      ])
    : await getPool().query("SELECT * FROM audit_log ORDER BY seq DESC LIMIT $1", [limit]);
  return result.rows.map(rowToEntry);
}

export interface ChainVerification {
  ok: boolean;
  checked: number;
  brokenAtSeq?: number;
  reason?: string;
}

/** Recomputes every hash from the start of the log and checks each row links to the one before it. */
export async function verifyAuditChain(): Promise<ChainVerification> {
  await ensureSchema();
  const result = await getPool().query("SELECT * FROM audit_log ORDER BY seq ASC");
  let prevHash = GENESIS_HASH;
  let checked = 0;
  for (const row of result.rows) {
    const entry = rowToEntry(row);
    if (entry.prevHash !== prevHash) {
      return { ok: false, checked, brokenAtSeq: entry.seq, reason: "Previous-hash link does not match" };
    }
    const expected = computeHash(prevHash, entry);
    if (entry.hash !== expected) {
      return { ok: false, checked, brokenAtSeq: entry.seq, reason: "Entry contents do not match its hash" };
    }
    prevHash = entry.hash;
    checked++;
  }
  return { ok: true, checked };
}
