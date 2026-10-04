import { randomUUID } from "crypto";
import { getPool, ensureSchema } from "./pgClient";
import { hashPassword, verifyPassword, validatePassword } from "./passwords";
import { Role, isRole } from "./rbac";

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  role: Role;
  clientId: string;
  active: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export function rowToUser(row: Record<string, unknown>): UserRecord {
  return {
    id: row.id as string,
    email: row.email as string,
    name: row.name as string,
    role: row.role as Role,
    clientId: row.client_id as string,
    active: row.active as boolean,
    lastLoginAt: row.last_login_at ? (row.last_login_at as Date).toISOString() : null,
    createdAt: (row.created_at as Date).toISOString(),
  };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function countUsers(): Promise<number> {
  await ensureSchema();
  const result = await getPool().query("SELECT COUNT(*) FROM users");
  return parseInt(result.rows[0].count, 10);
}

export async function createUser(params: {
  email: string;
  name: string;
  password: string;
  role: Role;
  clientId?: string;
}): Promise<UserRecord> {
  const email = normalizeEmail(params.email ?? "");
  if (!EMAIL_RE.test(email)) throw new Error("A valid email address is required");
  if (!params.name || !params.name.trim()) throw new Error("Name is required");
  if (!isRole(params.role)) throw new Error("Invalid role");
  const pwError = validatePassword(params.password);
  if (pwError) throw new Error(pwError);

  await ensureSchema();
  const passwordHash = await hashPassword(params.password);
  try {
    const result = await getPool().query(
      `INSERT INTO users (id, email, name, password_hash, role, client_id)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [randomUUID(), email, params.name.trim(), passwordHash, params.role, params.clientId?.trim() || "default-org"]
    );
    return rowToUser(result.rows[0]);
  } catch (err) {
    if ((err as { code?: string }).code === "23505") {
      throw new Error("A user with that email already exists");
    }
    throw err;
  }
}

export async function getUserById(id: string): Promise<UserRecord | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  await ensureSchema();
  const result = await getPool().query("SELECT * FROM users WHERE id = $1", [id]);
  return result.rows.length ? rowToUser(result.rows[0]) : null;
}

export async function listUsers(clientId?: string): Promise<UserRecord[]> {
  await ensureSchema();
  const result = clientId
    ? await getPool().query("SELECT * FROM users WHERE client_id = $1 ORDER BY created_at ASC", [clientId])
    : await getPool().query("SELECT * FROM users ORDER BY created_at ASC");
  return result.rows.map(rowToUser);
}

async function otherActiveAdmins(user: UserRecord): Promise<number> {
  const result = await getPool().query(
    "SELECT COUNT(*) FROM users WHERE role = 'admin' AND active = true AND client_id = $1 AND id <> $2",
    [user.clientId, user.id]
  );
  return parseInt(result.rows[0].count, 10);
}

/**
 * Changes a user's role, active flag or name. Refuses to demote or
 * deactivate the last active admin of an organization (nobody could manage
 * the account afterwards). A role or active change revokes the user's
 * sessions immediately, so the change takes effect on their next request
 * instead of whenever their session happens to expire.
 */
export async function updateUser(
  id: string,
  patch: { name?: string; role?: Role; active?: boolean }
): Promise<UserRecord> {
  const current = await getUserById(id);
  if (!current) throw new Error("User not found");

  const nextRole = patch.role ?? current.role;
  const nextActive = patch.active ?? current.active;
  if (patch.role !== undefined && !isRole(patch.role)) throw new Error("Invalid role");

  const losingAdmin = current.role === "admin" && current.active && (nextRole !== "admin" || !nextActive);
  if (losingAdmin && (await otherActiveAdmins(current)) === 0) {
    throw new Error("Cannot demote or deactivate the last active admin");
  }

  const name = patch.name !== undefined ? patch.name.trim() : current.name;
  if (!name) throw new Error("Name is required");

  const result = await getPool().query(
    "UPDATE users SET name = $2, role = $3, active = $4 WHERE id = $1 RETURNING *",
    [id, name, nextRole, nextActive]
  );

  if (nextRole !== current.role || nextActive !== current.active) {
    await getPool().query("DELETE FROM sessions WHERE user_id = $1", [id]);
  }
  return rowToUser(result.rows[0]);
}

export async function setUserPassword(id: string, newPassword: string): Promise<void> {
  const pwError = validatePassword(newPassword);
  if (pwError) throw new Error(pwError);
  await ensureSchema();
  const passwordHash = await hashPassword(newPassword);
  const result = await getPool().query(
    "UPDATE users SET password_hash = $2, failed_attempts = 0, locked_until = NULL WHERE id = $1",
    [id, passwordHash]
  );
  if (!result.rowCount) throw new Error("User not found");
  await getPool().query("DELETE FROM sessions WHERE user_id = $1", [id]);
}

export type LoginResult =
  | { ok: true; user: UserRecord }
  | { ok: false; code: "invalid" | "locked"; error: string; justLocked?: boolean };

let dummyHash: Promise<string> | null = null;

/**
 * Verifies an email and password. Unknown emails, wrong passwords and
 * deactivated accounts all return the same generic error, and an unknown
 * email still performs a password hash, so neither the message nor the
 * response time reveals whether an account exists. Five wrong passwords
 * lock the account for fifteen minutes.
 */
export async function authenticateUser(emailInput: string, password: string): Promise<LoginResult> {
  await ensureSchema();
  const email = normalizeEmail(emailInput ?? "");
  const invalid: LoginResult = { ok: false, code: "invalid", error: "Invalid email or password" };

  const result = await getPool().query("SELECT * FROM users WHERE email = $1", [email]);
  if (!result.rows.length) {
    dummyHash ??= hashPassword("timing-equalizer-not-a-real-password");
    await verifyPassword(String(password ?? ""), await dummyHash);
    return invalid;
  }

  const row = result.rows[0];
  const lockedUntil = row.locked_until ? (row.locked_until as Date) : null;
  if (lockedUntil && lockedUntil.getTime() > Date.now()) {
    return { ok: false, code: "locked", error: "Too many failed attempts. Try again in a few minutes." };
  }

  const matches = await verifyPassword(String(password ?? ""), row.password_hash as string);
  if (!matches || !row.active) {
    if (!matches) {
      const attempts = (row.failed_attempts as number) + 1;
      if (attempts >= MAX_FAILED_ATTEMPTS) {
        await getPool().query(
          "UPDATE users SET failed_attempts = 0, locked_until = now() + ($2 || ' minutes')::interval WHERE id = $1",
          [row.id, String(LOCK_MINUTES)]
        );
        return { ok: false, code: "locked", error: "Too many failed attempts. Try again in a few minutes.", justLocked: true };
      } else {
        await getPool().query("UPDATE users SET failed_attempts = $2 WHERE id = $1", [row.id, attempts]);
      }
    }
    return invalid;
  }

  const updated = await getPool().query(
    "UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = now() WHERE id = $1 RETURNING *",
    [row.id]
  );
  return { ok: true, user: rowToUser(updated.rows[0]) };
}
