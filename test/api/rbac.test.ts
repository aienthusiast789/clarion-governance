import { describe, it, expect, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST as loginPOST } from "@/app/api/auth/login/route";
import { POST as logoutPOST } from "@/app/api/auth/logout/route";
import { GET as meGET } from "@/app/api/auth/me/route";
import { GET as eventsGET } from "@/app/api/events/route";
import { GET as policiesGET, POST as policiesPOST } from "@/app/api/policies/route";
import { GET as approvalsGET } from "@/app/api/approvals/route";
import { POST as decidePOST } from "@/app/api/approvals/[approvalId]/decide/route";
import { GET as usersGET, POST as usersPOST } from "@/app/api/users/route";
import { PATCH as userPATCH } from "@/app/api/users/[id]/route";
import { GET as auditGET } from "@/app/api/audit-log/route";
import { POST as purgePOST } from "@/app/api/governance-events/purge/route";
import { POST as processPOST } from "@/app/api/process/route";
import { createUser } from "@/lib/users";
import { createApprovalRequest, getApproval } from "@/lib/approvals";
import { addEvent, getEvents } from "@/lib/db";
import { getPool } from "@/lib/pgClient";
import { listAudit, verifyAuditChain } from "@/lib/auditLog";
import type { PipelineEvent } from "@/lib/types";
import type { Role } from "@/lib/rbac";
import { getRequest, postRequest } from "../helpers";

const PW = "correct-horse-battery";
const ORG = "northwind";

afterEach(() => vi.unstubAllEnvs());

async function makeUser(email: string, role: Role, clientId = ORG) {
  return createUser({ email, name: email.split("@")[0], password: PW, role, clientId });
}

/** Logs in through the real route and returns the Cookie header value. */
async function login(email: string): Promise<string> {
  const res = await loginPOST(postRequest("/api/auth/login", { email, password: PW }));
  expect(res.status).toBe(200);
  return res.headers.get("set-cookie")!.split(";")[0];
}

function withCookie(cookie: string, extra: Record<string, string> = {}) {
  return { cookie, ...extra };
}

function patchRequest(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(new URL(url, "http://localhost:3000"), {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

async function seedEvent(clientId: string, prompt: string) {
  await addEvent({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    clientId,
    agentId: "agent-1",
    source: "custom_agent",
    originalPrompt: prompt,
    optimizedPrompt: prompt,
    clarity: { needsClarification: false, reason: "", question: null },
    router: { tier: "haiku", reason: "test", model: "claude-haiku-4-5", complexityScore: 1 },
    response: "secret response text",
    inputTokens: 1,
    outputTokens: 1,
    costUsd: 0.001,
    flags: [],
    actionFlags: [],
    mocked: true,
    latencyMs: 1,
  } as unknown as PipelineEvent);
}

async function pendingApproval(requestedBy: string | undefined, clientId = ORG) {
  return createApprovalRequest({
    traceId: crypto.randomUUID(),
    clientId,
    agentId: "agent-1",
    actionType: "model_call",
    requestedBy,
    originalRequest: { prompt: "do the thing", agentId: "agent-1" },
    reason: "needs a human",
  });
}

function decide(cookie: string, approvalId: string, body: Record<string, unknown>, headers: Record<string, string> = {}) {
  return decidePOST(postRequest(`/api/approvals/${approvalId}/decide`, body, withCookie(cookie, headers)), {
    params: Promise.resolve({ approvalId }),
  });
}

describe("login, session and logout", () => {
  it("sets an httpOnly session cookie and /me reports the user and permissions", async () => {
    await makeUser("ada@northwind.test", "approver");
    const res = await loginPOST(postRequest("/api/auth/login", { email: "ada@northwind.test", password: PW }));
    const setCookie = res.headers.get("set-cookie")!;
    expect(setCookie).toMatch(/clarion_session=/);
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");

    const me = await meGET(getRequest("/api/auth/me", { cookie: setCookie.split(";")[0] }));
    const data = await me.json();
    expect(me.status).toBe(200);
    expect(data.user).toMatchObject({ email: "ada@northwind.test", role: "approver", clientId: ORG });
    expect(data.permissions).toContain("approvals:decide");
    expect(data.permissions).not.toContain("policies:write");
    expect(JSON.stringify(data)).not.toMatch(/password|hash/i);
  });

  it("rejects a wrong password without revealing whether the account exists", async () => {
    await makeUser("ada@northwind.test", "viewer");
    const wrong = await loginPOST(postRequest("/api/auth/login", { email: "ada@northwind.test", password: "wrong-password-123" }));
    const ghost = await loginPOST(postRequest("/api/auth/login", { email: "ghost@northwind.test", password: PW }));
    expect(wrong.status).toBe(401);
    expect(ghost.status).toBe(401);
    expect(await wrong.json()).toEqual(await ghost.json());
  });

  it("logout invalidates the session server-side", async () => {
    await makeUser("ada@northwind.test", "viewer");
    const cookie = await login("ada@northwind.test");
    expect((await meGET(getRequest("/api/auth/me", { cookie }))).status).toBe(200);
    await logoutPOST(postRequest("/api/auth/logout", {}, { cookie }));
    expect((await meGET(getRequest("/api/auth/me", { cookie }))).status).toBe(401);
  });

  it("bootstraps the first admin from env vars only while no users exist", async () => {
    vi.stubEnv("BOOTSTRAP_ADMIN_EMAIL", "root@northwind.test");
    vi.stubEnv("BOOTSTRAP_ADMIN_PASSWORD", PW);
    vi.stubEnv("BOOTSTRAP_ORG_ID", ORG);
    const res = await loginPOST(postRequest("/api/auth/login", { email: "root@northwind.test", password: PW }));
    expect(res.status).toBe(200);
    expect((await res.json()).user.role).toBe("admin");

    // Once a user exists, the bootstrap vars do nothing for anyone else.
    vi.stubEnv("BOOTSTRAP_ADMIN_EMAIL", "second@northwind.test");
    const second = await loginPOST(postRequest("/api/auth/login", { email: "second@northwind.test", password: PW }));
    expect(second.status).toBe(401);
  });
});

describe("role enforcement over HTTP", () => {
  it("admins can write policies, approvers and auditors cannot", async () => {
    await makeUser("admin@northwind.test", "admin");
    await makeUser("approver@northwind.test", "approver");
    await makeUser("auditor@northwind.test", "auditor");
    const body = { policyId: "p1", name: "P1", rules: [] };

    const admin = await policiesPOST(postRequest("/api/policies", body, withCookie(await login("admin@northwind.test"))));
    expect(admin.status).toBe(200);
    for (const who of ["approver", "auditor"]) {
      const res = await policiesPOST(postRequest("/api/policies", body, withCookie(await login(`${who}@northwind.test`))));
      expect(res.status).toBe(403);
      expect((await res.json()).error).toMatch(/role cannot/);
    }
  });

  it("viewers cannot read policies; approvers and auditors can", async () => {
    await makeUser("viewer@northwind.test", "viewer");
    await makeUser("approver@northwind.test", "approver");
    expect((await policiesGET(getRequest("/api/policies", withCookie(await login("viewer@northwind.test"))))).status).toBe(403);
    expect((await policiesGET(getRequest("/api/policies", withCookie(await login("approver@northwind.test"))))).status).toBe(200);
  });

  it("records the logged-in user as the policy author, ignoring createdBy in the body", async () => {
    await makeUser("admin@northwind.test", "admin");
    const cookie = await login("admin@northwind.test");
    await policiesPOST(postRequest("/api/policies", { policyId: "p1", name: "P1", rules: [], createdBy: "the-ceo@northwind.test" }, withCookie(cookie)));
    const row = await getPool().query("SELECT created_by FROM policies WHERE policy_id = 'p1'");
    expect(row.rows[0].created_by).toBe("admin@northwind.test");
  });

  it("only admins can manage users", async () => {
    await makeUser("admin@northwind.test", "admin");
    await makeUser("approver@northwind.test", "approver");
    expect((await usersGET(getRequest("/api/users", withCookie(await login("approver@northwind.test"))))).status).toBe(403);
    const list = await usersGET(getRequest("/api/users", withCookie(await login("admin@northwind.test"))));
    expect(list.status).toBe(200);
    expect(JSON.stringify(await list.json())).not.toMatch(/password_hash|scrypt\$/);
  });

  it("creates users inside the admin's own organization, whatever the body says", async () => {
    await makeUser("admin@northwind.test", "admin");
    const cookie = await login("admin@northwind.test");
    const res = await usersPOST(
      postRequest("/api/users", { email: "new@northwind.test", name: "New", password: PW, role: "viewer", clientId: "other-org" }, withCookie(cookie))
    );
    expect(res.status).toBe(200);
    expect((await res.json()).user.clientId).toBe(ORG);
  });

  it("redacts prompts and responses for viewers and approvers, but not auditors or admins", async () => {
    await seedEvent(ORG, "confidential board memo");
    await makeUser("viewer@northwind.test", "viewer");
    await makeUser("auditor@northwind.test", "auditor");

    const viewer = await (await eventsGET(getRequest("/api/events", withCookie(await login("viewer@northwind.test"))))).json();
    expect(viewer.contentRedacted).toBe(true);
    expect(JSON.stringify(viewer.events)).not.toContain("confidential board memo");
    expect(JSON.stringify(viewer.events)).not.toContain("secret response text");
    expect(viewer.stats.totalRequests).toBe(1); // the numbers are still there

    const auditor = await (await eventsGET(getRequest("/api/events", withCookie(await login("auditor@northwind.test"))))).json();
    expect(auditor.contentRedacted).toBe(false);
    expect(auditor.events[0].originalPrompt).toBe("confidential board memo");
  });

  it("keeps organizations apart: a user never sees another organization's events", async () => {
    await seedEvent(ORG, "northwind prompt");
    await seedEvent("globex", "globex prompt");
    await makeUser("auditor@northwind.test", "auditor");
    const data = await (await eventsGET(getRequest("/api/events", withCookie(await login("auditor@northwind.test"))))).json();
    expect(data.events).toHaveLength(1);
    expect(data.events[0].clientId).toBe(ORG);
  });

  it("rejects a cross-origin POST that rides on the session cookie", async () => {
    await makeUser("admin@northwind.test", "admin");
    const cookie = await login("admin@northwind.test");
    const res = await policiesPOST(
      postRequest("/api/policies", { policyId: "p1", name: "P1", rules: [] }, withCookie(cookie, { origin: "https://evil.example", host: "localhost:3000" }))
    );
    expect(res.status).toBe(403);
    const same = await policiesPOST(
      postRequest("/api/policies", { policyId: "p1", name: "P1", rules: [] }, withCookie(cookie, { origin: "http://localhost:3000", host: "localhost:3000" }))
    );
    expect(same.status).toBe(200);
  });
});

describe("approvals: identity and separation of duties", () => {
  it("admins cannot approve, even though they can configure everything else", async () => {
    await makeUser("admin@northwind.test", "admin");
    const approval = await pendingApproval(undefined);
    const res = await decide(await login("admin@northwind.test"), approval.approvalId, { decision: "rejected" });
    expect(res.status).toBe(403);
    expect((await getApproval(approval.approvalId))?.status).toBe("pending");
  });

  it("takes the approver's identity from the session and ignores decidedBy in the body", async () => {
    await makeUser("approver@northwind.test", "approver");
    const approval = await pendingApproval(undefined);
    const res = await decide(await login("approver@northwind.test"), approval.approvalId, {
      decision: "rejected",
      decidedBy: "someone-else@northwind.test",
    });
    expect(res.status).toBe(200);
    expect((await getApproval(approval.approvalId))?.decidedBy).toBe("approver@northwind.test");
  });

  it("blocks approving or rejecting a request you made yourself", async () => {
    await makeUser("approver@northwind.test", "approver");
    await makeUser("other@northwind.test", "approver");
    const approval = await pendingApproval("approver@northwind.test");

    const self = await decide(await login("approver@northwind.test"), approval.approvalId, { decision: "rejected" });
    expect(self.status).toBe(403);
    expect((await self.json()).error).toMatch(/yourself/);
    expect((await getApproval(approval.approvalId))?.status).toBe("pending");

    const other = await decide(await login("other@northwind.test"), approval.approvalId, { decision: "rejected" });
    expect(other.status).toBe(200);
  });

  it("makes another organization's approval look like it does not exist", async () => {
    await makeUser("approver@northwind.test", "approver");
    const foreign = await pendingApproval(undefined, "globex");
    const res = await decide(await login("approver@northwind.test"), foreign.approvalId, { decision: "rejected" });
    expect(res.status).toBe(404);
  });

  it("only lists the user's own organization's pending approvals", async () => {
    await makeUser("approver@northwind.test", "approver");
    await pendingApproval(undefined, ORG);
    await pendingApproval(undefined, "globex");
    const data = await (await approvalsGET(getRequest("/api/approvals", withCookie(await login("approver@northwind.test"))))).json();
    expect(data.approvals).toHaveLength(1);
    expect(data.approvals[0].clientId).toBe(ORG);
  });

  it("records who asked when a logged-in user's request needs approval", async () => {
    await makeUser("admin@northwind.test", "admin");
    await makeUser("approver@northwind.test", "approver");
    const adminCookie = await login("admin@northwind.test");
    const policyRes = await policiesPOST(
      postRequest(
        "/api/policies",
        {
          policyId: "cost-approval",
          name: "High cost requires approval",
          rules: [{ conditions: [{ field: "requestedCost", op: "gt", value: 0.00001 }], decision: "APPROVAL", reason: "Cost exceeds threshold, requires approval" }],
        },
        withCookie(adminCookie)
      )
    );
    expect(policyRes.status).toBe(200);

    // A different logged-in user (an approver) submits through the Live console.
    const requesterCookie = await login("approver@northwind.test");
    const res = await processPOST(
      postRequest(
        "/api/process",
        { prompt: "Write a three-sentence product description for a stainless steel water bottle", agentId: "console", source: "custom_agent" },
        withCookie(requesterCookie)
      )
    );
    const data = await res.json();
    expect(data.status).toBe("approval_required");

    const approval = await getApproval(data.approvalId);
    expect(approval?.requestedBy).toBe("approver@northwind.test");
    expect(approval?.clientId).toBe(ORG);

    // The requester can't decide their own request, even though their role allows approving in general.
    const self = await decide(requesterCookie, data.approvalId, { decision: "rejected" });
    expect(self.status).toBe(403);
    expect((await getApproval(data.approvalId))?.status).toBe("pending");

    // A second approver can.
    await makeUser("approver2@northwind.test", "approver");
    const other = await decide(await login("approver2@northwind.test"), data.approvalId, { decision: "rejected" });
    expect(other.status).toBe(200);
    expect((await getApproval(data.approvalId))?.decidedBy).toBe("approver2@northwind.test");
  });
});

describe("user management safeguards", () => {
  it("changing a role revokes that user's sessions immediately", async () => {
    const admin = await makeUser("admin@northwind.test", "admin");
    const viewer = await makeUser("viewer@northwind.test", "viewer");
    const viewerCookie = await login("viewer@northwind.test");
    const adminCookie = await login("admin@northwind.test");
    expect(admin.id).not.toBe(viewer.id);

    const res = await userPATCH(patchRequest(`/api/users/${viewer.id}`, { role: "auditor" }, withCookie(adminCookie)), {
      params: Promise.resolve({ id: viewer.id }),
    });
    expect(res.status).toBe(200);
    expect((await meGET(getRequest("/api/auth/me", { cookie: viewerCookie }))).status).toBe(401);
  });

  it("does not let an admin change their own role or deactivate themselves", async () => {
    const admin = await makeUser("admin@northwind.test", "admin");
    await makeUser("admin2@northwind.test", "admin");
    const cookie = await login("admin@northwind.test");
    const res = await userPATCH(patchRequest(`/api/users/${admin.id}`, { role: "viewer" }, withCookie(cookie)), {
      params: Promise.resolve({ id: admin.id }),
    });
    expect(res.status).toBe(400);
  });

  it("does not expose or edit users from another organization", async () => {
    await makeUser("admin@northwind.test", "admin");
    const foreign = await makeUser("admin@globex.test", "admin", "globex");
    const cookie = await login("admin@northwind.test");
    const res = await userPATCH(patchRequest(`/api/users/${foreign.id}`, { active: false }, withCookie(cookie)), {
      params: Promise.resolve({ id: foreign.id }),
    });
    expect(res.status).toBe(404);
  });
});

describe("strict mode (REQUIRE_LOGIN=true)", () => {
  it("stops the shared admin key from approving, reconfiguring or managing users", async () => {
    vi.stubEnv("REQUIRE_LOGIN", "true");
    vi.stubEnv("ADMIN_KEY", "shared-secret");
    const approval = await pendingApproval(undefined);
    const key = { "x-admin-key": "shared-secret" };

    const decideRes = await decidePOST(
      postRequest(`/api/approvals/${approval.approvalId}/decide`, { decision: "rejected", decidedBy: "me" }, key),
      { params: Promise.resolve({ approvalId: approval.approvalId }) }
    );
    expect(decideRes.status).toBe(401);
    expect((await policiesPOST(postRequest("/api/policies", { policyId: "p", name: "P", rules: [] }, key))).status).toBe(401);
    expect((await usersGET(getRequest("/api/users", key))).status).toBe(401);
    expect((await eventsGET(getRequest("/api/events", key))).status).toBe(401);
  });

  it("still lets the shared key run an unattended retention purge, and audits it", async () => {
    vi.stubEnv("REQUIRE_LOGIN", "true");
    vi.stubEnv("ADMIN_KEY", "shared-secret");
    const res = await purgePOST(postRequest("/api/governance-events/purge", { days: 30 }, { "x-admin-key": "shared-secret" }));
    expect(res.status).toBe(200);
    const entries = await listAudit();
    expect(entries.map((e) => e.details?.phase)).toEqual(expect.arrayContaining(["requested", "completed"]));
    expect(entries.every((e) => e.actorId === "admin-key")).toBe(true);
  });

  it("disables the zero-config demo fallback: no login and no key means no access", async () => {
    vi.stubEnv("REQUIRE_LOGIN", "true");
    const res = await processPOST(postRequest("/api/process", { prompt: "hello there, summarize my day", agentId: "a" }, {}));
    expect(res.status).toBe(401);
    expect((await res.json()).error).toMatch(/login required/i);
  });

  it("lets a logged-in user submit through the Live console without an API key; viewers cannot", async () => {
    vi.stubEnv("REQUIRE_LOGIN", "true");
    await makeUser("auditor@northwind.test", "auditor");
    await makeUser("viewer@northwind.test", "viewer");

    const ok = await processPOST(
      postRequest("/api/process", { prompt: "Summarize the quarterly risk review in two sentences", agentId: "console" }, withCookie(await login("auditor@northwind.test")))
    );
    expect(ok.status).toBe(200);
    expect((await getEvents(ORG)).length).toBeGreaterThan(0);

    const denied = await processPOST(
      postRequest("/api/process", { prompt: "Summarize the quarterly risk review in two sentences", agentId: "console" }, withCookie(await login("viewer@northwind.test")))
    );
    expect(denied.status).toBe(401);
    expect((await denied.json()).error).toMatch(/read-only/);
  });
});

describe("admin audit log", () => {
  it("records logins, user changes and decisions with the actor, and verifies cleanly", async () => {
    await makeUser("admin@northwind.test", "admin");
    await makeUser("approver@northwind.test", "approver");
    const adminCookie = await login("admin@northwind.test");

    await usersPOST(postRequest("/api/users", { email: "new@northwind.test", name: "New", password: PW, role: "viewer" }, withCookie(adminCookie)));
    const approval = await pendingApproval(undefined);
    await decide(await login("approver@northwind.test"), approval.approvalId, { decision: "rejected" });

    const actions = (await listAudit()).map((e) => `${e.actorId}:${e.action}`);
    expect(actions).toEqual(
      expect.arrayContaining([
        "admin@northwind.test:auth.login",
        "admin@northwind.test:user.create",
        "approver@northwind.test:approval.reject",
      ])
    );
    expect(JSON.stringify(await listAudit())).not.toContain(PW);
    expect((await verifyAuditChain()).ok).toBe(true);
  });

  it("is readable by admins and auditors only, and can be verified and exported", async () => {
    await makeUser("admin@northwind.test", "admin");
    await makeUser("auditor@northwind.test", "auditor");
    await makeUser("viewer@northwind.test", "viewer");

    expect((await auditGET(getRequest("/api/audit-log", withCookie(await login("viewer@northwind.test"))))).status).toBe(403);

    const res = await auditGET(getRequest("/api/audit-log?verify=1", withCookie(await login("auditor@northwind.test"))));
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.verification.ok).toBe(true);

    const csv = await auditGET(getRequest("/api/audit-log?format=csv", withCookie(await login("admin@northwind.test"))));
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(await csv.text()).toMatch(/^seq,timestamp,actor,role,action/);
  });
});

describe("login rate limiting", () => {
  it("returns 429 with Retry-After after too many attempts from one address", async () => {
    const { POST } = await import("@/app/api/auth/login/route");
    const attempt = () =>
      POST(
        new NextRequest("http://localhost/api/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" },
          body: JSON.stringify({ email: "nobody@example.com", password: "wrong-password-123" }),
        })
      );
    let last: Response | undefined;
    for (let i = 0; i < 21; i++) last = await attempt();
    expect(last!.status).toBe(429);
    expect(Number(last!.headers.get("retry-after"))).toBeGreaterThan(0);

    // A different address is unaffected.
    const other = await POST(
      new NextRequest("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.4" },
        body: JSON.stringify({ email: "nobody@example.com", password: "wrong-password-123" }),
      })
    );
    expect(other.status).toBe(401);
  });
});
