import { describe, it, expect, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { getPool } from "@/lib/pgClient";
import { DEMO_ACCOUNTS, resetDemo, runScenario } from "@/lib/demo";
import { verifyAuditChain } from "@/lib/auditLog";
import { GET as accounts } from "@/app/api/demo/accounts/route";
import { POST as demoLogin } from "@/app/api/demo/login/route";
import { POST as demoReset } from "@/app/api/demo/reset/route";
import { GET as listApprovals } from "@/app/api/approvals/route";
import { POST as decide } from "@/app/api/approvals/[approvalId]/decide/route";

afterEach(() => {
  delete process.env.DEMO_MODE;
});

const post = (url: string, body?: unknown, cookie?: string) =>
  new NextRequest(`http://localhost${url}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });

async function loginAs(email: string): Promise<string> {
  const res = await demoLogin(post("/api/demo/login", { email }));
  expect(res.status).toBe(200);
  return res.headers.get("set-cookie")!.split(";")[0];
}

describe("demo mode", () => {
  it("does not exist unless DEMO_MODE=true", async () => {
    expect((await accounts()).status).toBe(404);
    expect((await demoLogin(post("/api/demo/login", { email: DEMO_ACCOUNTS[0].email }))).status).toBe(404);
    expect((await demoReset(post("/api/demo/reset"))).status).toBe(404);
  });

  it("seeds on first visit and lists one account per role", async () => {
    process.env.DEMO_MODE = "true";
    const res = await accounts();
    const data = await res.json();
    expect(data.accounts.map((a: { role: string }) => a.role).sort()).toEqual(["admin", "approver", "auditor", "viewer"]);
    const pending = await getPool().query("SELECT COUNT(*)::int n FROM approvals WHERE status = 'pending'");
    expect(pending.rows[0].n).toBe(3);
  });

  it("refuses one-click login for anyone who is not a demo account", async () => {
    process.env.DEMO_MODE = "true";
    await accounts();
    const res = await demoLogin(post("/api/demo/login", { email: "attacker@example.com" }));
    expect(res.status).toBe(400);
  });

  it("demo passwords are unusable through the normal login", async () => {
    process.env.DEMO_MODE = "true";
    await accounts();
    const { authenticateUser } = await import("@/lib/users");
    expect((await authenticateUser(DEMO_ACCOUNTS[0].email, "password1234")).ok).toBe(false);
  });

  it("enforces the story: admin cannot approve, approver can, approver cannot approve own request", async () => {
    process.env.DEMO_MODE = "true";
    await accounts();
    const adminCookie = await loginAs("priya.shah@northwind.example");
    const approverCookie = await loginAs("marcus.lee@northwind.example");

    const list = await (await listApprovals(new NextRequest("http://localhost/api/approvals", { headers: { cookie: approverCookie } }))).json();
    const own = list.approvals.find((a: { requestedBy: string | null }) => a.requestedBy === "marcus.lee@northwind.example");
    const other = list.approvals.find((a: { requestedBy: string | null }) => !a.requestedBy);
    expect(own).toBeDefined();
    expect(other).toBeDefined();

    const ctx = (id: string) => ({ params: Promise.resolve({ approvalId: id }) });
    const asAdmin = await decide(post(`/api/approvals/${other.approvalId}/decide`, { decision: "rejected" }, adminCookie), ctx(other.approvalId));
    expect(asAdmin.status).toBe(403);
    const ownByMarcus = await decide(post(`/api/approvals/${own.approvalId}/decide`, { decision: "rejected" }, approverCookie), ctx(own.approvalId));
    expect(ownByMarcus.status).toBe(403);
    const ok = await decide(post(`/api/approvals/${other.approvalId}/decide`, { decision: "rejected" }, approverCookie), ctx(other.approvalId));
    expect(ok.status).toBe(200);
  });

  it("scenario attributes the held action to the person who ran it, with one allow, one block, one approval", async () => {
    process.env.DEMO_MODE = "true";
    await accounts();
    const steps = await runScenario("priya.shah@northwind.example");
    expect(steps.map((s) => s.decision)).toEqual(["ALLOW", "BLOCK", "APPROVAL"]);
    const row = await getPool().query("SELECT requested_by FROM approvals WHERE approval_id = $1", [steps[2].approvalId]);
    expect(row.rows[0].requested_by).toBe("priya.shah@northwind.example");
  });

  it("reset restores the starting state, removes added users, and keeps the audit chain intact", async () => {
    process.env.DEMO_MODE = "true";
    await accounts();
    await runScenario("priya.shah@northwind.example");
    await getPool().query("UPDATE users SET role = 'viewer' WHERE email = 'marcus.lee@northwind.example'");
    const { createUser } = await import("@/lib/users");
    await createUser({ email: "extra@northwind.example", name: "Extra", password: "long-enough-pass", role: "viewer", clientId: "northwind-demo" });

    await resetDemo({ label: "priya.shah@northwind.example", role: "admin" });

    const pending = await getPool().query("SELECT COUNT(*)::int n FROM approvals WHERE status = 'pending'");
    expect(pending.rows[0].n).toBe(3);
    const marcus = await getPool().query("SELECT role FROM users WHERE email = 'marcus.lee@northwind.example'");
    expect(marcus.rows[0].role).toBe("approver");
    const extra = await getPool().query("SELECT 1 FROM users WHERE email = 'extra@northwind.example'");
    expect(extra.rows).toHaveLength(0);
    expect((await verifyAuditChain()).ok).toBe(true);
  });

  it("admin can reset over HTTP but an approver cannot", async () => {
    process.env.DEMO_MODE = "true";
    await accounts();
    const approverCookie = await loginAs("marcus.lee@northwind.example");
    expect((await demoReset(post("/api/demo/reset", undefined, approverCookie))).status).toBe(403);
    const adminCookie = await loginAs("priya.shah@northwind.example");
    expect((await demoReset(post("/api/demo/reset", undefined, adminCookie))).status).toBe(200);
  });
});
