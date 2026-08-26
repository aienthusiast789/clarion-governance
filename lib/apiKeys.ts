import crypto from "crypto";
import { getPool, ensureSchema } from "./pgClient";

/**
 * Real API key management, backed by Postgres. The raw key is shown
 * exactly once, at creation; only its SHA-256 hash is ever stored.
 */

export interface ApiKeyRecord {
  id: string;
  clientId: string;
  label: string;
  keyHash: string;
  keyPrefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revoked: boolean;
  revokedAt: string | null;
}

function rowToRecord(row: Record<string, unknown>): ApiKeyRecord {
  return {
    id: row.id as string,
    clientId: row.client_id as string,
    label: row.label as string,
    keyHash: row.key_hash as string,
    keyPrefix: row.key_prefix as string,
    createdAt: (row.created_at as Date).toISOString(),
    lastUsedAt: row.last_used_at ? (row.last_used_at as Date).toISOString() : null,
    revoked: row.revoked as boolean,
    revokedAt: row.revoked_at ? (row.revoked_at as Date).toISOString() : null,
  };
}

function hashKey(rawKey: string): string {
  return crypto.createHash("sha256").update(rawKey).digest("hex");
}

export async function generateApiKey(
  clientId: string,
  label: string
): Promise<{ rawKey: string; record: ApiKeyRecord }> {
  await ensureSchema();
  const rawKey = "key_" + crypto.randomBytes(24).toString("hex");
  const id = crypto.randomUUID();
  const keyHash = hashKey(rawKey);
  const keyPrefix = rawKey.slice(0, 12);

  const result = await getPool().query(
    `INSERT INTO api_keys (id, client_id, label, key_hash, key_prefix)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [id, clientId, label, keyHash, keyPrefix]
  );
  return { rawKey, record: rowToRecord(result.rows[0]) };
}

export async function listApiKeys(): Promise<ApiKeyRecord[]> {
  await ensureSchema();
  const result = await getPool().query("SELECT * FROM api_keys ORDER BY created_at DESC");
  return result.rows.map(rowToRecord);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function revokeApiKey(id: string): Promise<boolean> {
  // A malformed id (not a UUID at all) must return false, not let Postgres
  // throw a raw type error for an invalid UUID literal — a real edge case
  // Postgres surfaced during testing that the old JSON-file version could
  // never have caught.
  if (!UUID_RE.test(id)) return false;

  await ensureSchema();
  const result = await getPool().query(
    `UPDATE api_keys SET revoked = true, revoked_at = now()
     WHERE id = $1 AND revoked = false RETURNING id`,
    [id]
  );
  return (result.rowCount ?? 0) > 0;
}

export async function findClientByRawKey(rawKey: string): Promise<string | null> {
  await ensureSchema();
  const hash = hashKey(rawKey);
  const result = await getPool().query(
    "SELECT client_id FROM api_keys WHERE key_hash = $1 AND revoked = false",
    [hash]
  );
  if (result.rowCount === 0) return null;

  // Fire-and-forget lastUsedAt update — a slightly stale timestamp is
  // harmless, and auth shouldn't block on a second write per request.
  getPool()
    .query("UPDATE api_keys SET last_used_at = now() WHERE key_hash = $1", [hash])
    .catch(() => {});

  return result.rows[0].client_id as string;
}

/**
 * Distinct from checking "any active keys" on purpose. Used only to decide
 * whether authenticate() should fall open for zero-config local dev — and
 * it must stay true forever once a single key has ever been created, even
 * after every key is later revoked. Using an "any active?" check here
 * instead would be a real security bug: revoking your last active key
 * would make the system decide "no keys configured" and grant
 * unauthenticated access to everyone.
 */
export async function hasAnyKeyRecordsEver(): Promise<boolean> {
  await ensureSchema();
  const result = await getPool().query("SELECT 1 FROM api_keys LIMIT 1");
  return (result.rowCount ?? 0) > 0;
}
