import { describe, it, expect } from "vitest";
import { getPool } from "@/lib/pgClient";
import { hashPassword, verifyPassword, validatePassword } from "@/lib/passwords";
import { authenticateUser, createUser, updateUser, listUsers } from "@/lib/users";
import { createSession, validateSession, destroySession } from "@/lib/sessions";
import { recordAudit, verifyAuditChain, listAudit } from "@/lib/auditLog";
import { can, permissionsFor, ROLES } from "@/lib/rbac";

const PW = "correct-horse-battery";

describe("passwords", () => {
  it("hashes with a random salt and verifies only the right password", async () => {
    const a = await hashPassword(PW);
    const b = await hashPassword(PW);
    expect(a).not.toBe(b);
    expect(a.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword(PW, a)).toBe(true);
    expect(await verifyPassword("wrong-password-123", a)).toBe(false);
  });

  it("rejects malformed stored hashes instead of throwing", async () => {
    expect(await verifyPassword(PW, "not-a-hash")).toBe(false);
    expect(await verifyPassword(PW, "scrypt$x$y$z$AA==$AA==")).toBe(false);
  });

  it("enforces a minimum length", () => {
    expect(validatePassword("short")).toMatch(/at least/);
    expect(validatePassword(PW)).toBeNull();
  });
});

describe("users", () => {
  it("creates a user with a normalized email and never stores the password in plain text", async () => {
    const user = await createUser({ email: "  Ada@Example.com ", name: "Ada", password: PW, role: "admin" });
    expect(user.email).toBe("ada@example.com");
    const row = await getPool().query("SELECT password_hash FROM users WHERE id = $1", [user.id]);
    expect(row.rows[0].password_hash).not.toContain(PW);
  });

  it("rejects duplicate emails, bad roles and weak passwords", async () => {
    await createUser({ email: "a@example.com", name: "A", password: PW, role: "viewer" });
    await expect(createUser({ email: "A@example.com", name: "A2", password: PW, role: "viewer" })).rejects.toThrow(/already exists/);
    await expect(createUser({ email: "b@example.com", name: "B", password: PW, role: "root" as never })).rejects.toThrow(/role/i);
    await expect(createUser({ email: "c@example.com", name: "C", password: "short", role: "viewer" })).rejects.toThrow(/at least/);
  });

  it("returns the same generic error for an unknown email and a wrong password", async () => {
    await createUser({ email: "real@example.com", name: "Real", password: PW, role: "viewer" });
    const unknown = await authenticateUser("ghost@example.com", PW);
    const wrong = await authenticateUser("real@example.com", "wrong-password-123");
    expect(unknown).toEqual(wrong);
    expect(unknown.ok).toBe(false);
  });

  it("locks the account after five wrong passwords, even for the right password", async () => {
    await createUser({ email: "lock@example.com", name: "Lock", password: PW, role: "viewer" });
    let last;
    for (let i = 0; i < 5; i++) last = await authenticateUser("lock@example.com", "wrong-password-123");
    expect(last).toMatchObject({ ok: false, code: "locked", justLocked: true });
    const afterLock = await authenticateUser("lock@example.com", PW);
    expect(afterLock).toMatchObject({ ok: false, code: "locked" });
  });

  it("does not let a deactivated user log in", async () => {
    const admin = await createUser({ email: "admin@example.com", name: "Admin", password: PW, role: "admin" });
    const viewer = await createUser({ email: "v@example.com", name: "V", password: PW, role: "viewer", clientId: admin.clientId });
    await updateUser(viewer.id, { active: false });
    expect((await authenticateUser("v@example.com", PW)).ok).toBe(false);
  });

  it("refuses to demote or deactivate the last active admin", async () => {
    const admin = await createUser({ email: "only@example.com", name: "Only", password: PW, role: "admin" });
    await expect(updateUser(admin.id, { role: "viewer" })).rejects.toThrow(/last active admin/);
    await expect(updateUser(admin.id, { active: false })).rejects.toThrow(/last active admin/);

    const second = await createUser({ email: "second@example.com", name: "Second", password: PW, role: "admin" });
    await expect(updateUser(second.id, { role: "viewer" })).resolves.toMatchObject({ role: "viewer" });
    expect((await listUsers()).filter((u) => u.role === "admin" && u.active)).toHaveLength(1);
  });
});

describe("sessions", () => {
  it("validates a fresh token, stores only its hash, and revokes on logout", async () => {
    const user = await createUser({ email: "s@example.com", name: "S", password: PW, role: "viewer" });
    const { token } = await createSession(user.id);

    const stored = await getPool().query("SELECT token_hash FROM sessions");
    expect(stored.rows[0].token_hash).not.toBe(token);

    expect((await validateSession(token))?.email).toBe("s@example.com");
    await destroySession(token);
    expect(await validateSession(token)).toBeNull();
  });

  it("rejects an expired session and an unknown token", async () => {
    const user = await createUser({ email: "e@example.com", name: "E", password: PW, role: "viewer" });
    const { token } = await createSession(user.id);
    await getPool().query("UPDATE sessions SET expires_at = now() - interval '1 minute'");
    expect(await validateSession(token)).toBeNull();
    expect(await validateSession("not-a-real-token")).toBeNull();
  });

  it("revokes sessions immediately when a role changes or the user is deactivated", async () => {
    const admin = await createUser({ email: "adm@example.com", name: "Adm", password: PW, role: "admin" });
    const user = await createUser({ email: "u@example.com", name: "U", password: PW, role: "approver", clientId: admin.clientId });

    const first = await createSession(user.id);
    await updateUser(user.id, { role: "auditor" });
    expect(await validateSession(first.token)).toBeNull();

    const second = await createSession(user.id);
    await updateUser(user.id, { active: false });
    expect(await validateSession(second.token)).toBeNull();
  });
});

describe("role matrix (separation of duties)", () => {
  it("admins configure but cannot approve; approvers approve but cannot configure", () => {
    expect(can("admin", "policies:write")).toBe(true);
    expect(can("admin", "approvals:decide")).toBe(false);
    expect(can("approver", "approvals:decide")).toBe(true);
    expect(can("approver", "policies:write")).toBe(false);
    expect(can("approver", "users:manage")).toBe(false);
  });

  it("auditors read evidence but change nothing; viewers see only the dashboard", () => {
    expect(can("auditor", "audit:read")).toBe(true);
    expect(can("auditor", "events:read_content")).toBe(true);
    for (const write of ["policies:write", "tools:write", "keys:manage", "users:manage", "approvals:decide", "retention:purge"] as const) {
      expect(can("auditor", write)).toBe(false);
    }
    expect(permissionsFor("viewer")).toEqual(["dashboard:view"]);
  });

  it("every role can view the dashboard", () => {
    for (const role of ROLES) expect(can(role, "dashboard:view")).toBe(true);
  });
});

describe("audit log hash chain", () => {
  const entry = (n: number) => ({
    actorType: "user" as const,
    actorId: "a@example.com",
    actorRole: "admin",
    action: "test.action",
    details: { n, nested: { b: 2, a: 1 } },
  });

  it("chains entries and verifies cleanly", async () => {
    await recordAudit(entry(1));
    await recordAudit(entry(2));
    await recordAudit(entry(3));
    const entries = await listAudit();
    expect(entries).toHaveLength(3);
    expect(entries[2].prevHash).toBe("0".repeat(64));
    expect(entries[1].prevHash).toBe(entries[2].hash);
    expect(await verifyAuditChain()).toEqual({ ok: true, checked: 3 });
  });

  it("refuses UPDATE and DELETE at the database level", async () => {
    await recordAudit(entry(1));
    await expect(getPool().query("UPDATE audit_log SET action = 'forged'")).rejects.toThrow(/append-only/);
    await expect(getPool().query("DELETE FROM audit_log")).rejects.toThrow(/append-only/);
  });

  it("detects tampering even when the trigger is bypassed", async () => {
    await recordAudit(entry(1));
    await recordAudit(entry(2));
    await recordAudit(entry(3));

    const client = await getPool().connect();
    try {
      await client.query("ALTER TABLE audit_log DISABLE TRIGGER audit_log_append_only");
      await client.query("UPDATE audit_log SET actor_id = 'someone-else@example.com' WHERE seq = (SELECT MIN(seq) + 1 FROM audit_log)");
      await client.query("ALTER TABLE audit_log ENABLE TRIGGER audit_log_append_only");
    } finally {
      client.release();
    }

    const result = await verifyAuditChain();
    expect(result.ok).toBe(false);
    expect(result.brokenAtSeq).toBeDefined();
  });

  it("detects a deleted entry", async () => {
    await recordAudit(entry(1));
    await recordAudit(entry(2));
    await recordAudit(entry(3));

    const client = await getPool().connect();
    try {
      await client.query("ALTER TABLE audit_log DISABLE TRIGGER audit_log_append_only");
      await client.query("DELETE FROM audit_log WHERE seq = (SELECT MIN(seq) + 1 FROM audit_log)");
      await client.query("ALTER TABLE audit_log ENABLE TRIGGER audit_log_append_only");
    } finally {
      client.release();
    }
    expect((await verifyAuditChain()).ok).toBe(false);
  });

  it("stays consistent under concurrent writes", async () => {
    await Promise.all(Array.from({ length: 12 }, (_, i) => recordAudit(entry(i))));
    expect(await verifyAuditChain()).toEqual({ ok: true, checked: 12 });
  });
});
