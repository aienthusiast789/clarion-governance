import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { POST as loginPOST } from "@/app/api/auth/login/route";
import { GET as assetsGET, POST as assetsPOST } from "@/app/api/assets/route";
import { PATCH as assetPATCH } from "@/app/api/assets/[id]/route";
import { GET as estateGET } from "@/app/api/estate/route";
import { POST as syncPOST } from "@/app/api/connectors/sync/route";
import { POST as processPOST } from "@/app/api/process/route";
import { POST as createKeyPOST } from "@/app/api/keys/route";
import { createUser } from "@/lib/users";
import { listAudit } from "@/lib/auditLog";
import { getEstate } from "@/lib/estate";
import { getEvents } from "@/lib/db";
import { syncAllSources, ADAPTERS } from "@/lib/connectors/registry";
import { chatgptAdapter } from "@/lib/connectors/chatgptConnector";
import { databricksAdapter } from "@/lib/connectors/databricksConnector";
import { shadowAdapter } from "@/lib/connectors/shadowConnector";
import { copilotAdapter } from "@/lib/connectors/copilotConnector";
import type { Role } from "@/lib/rbac";
import type { ConnectorAdapter } from "@/lib/connectors/common";
import { getRequest, postRequest } from "../helpers";

const PW = "correct-horse-battery";
const ORG = "northwind";

async function login(email: string, role: Role, clientId = ORG): Promise<Record<string, string>> {
  await createUser({ email, name: email.split("@")[0], password: PW, role, clientId });
  const res = await loginPOST(postRequest("/api/auth/login", { email, password: PW }));
  expect(res.status).toBe(200);
  return { cookie: res.headers.get("set-cookie")!.split(";")[0] };
}

function patch(url: string, body: unknown, headers: Record<string, string>) {
  return new NextRequest(new URL(url, "http://localhost:3000"), {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

const ASSET = { name: "ChatGPT Enterprise", aiTool: "chatgpt", ownerName: "Jonas Weber", department: "Advisory", riskTier: "limited" };

describe("connector adapters normalize vendor records into one event shape", () => {
  it("each adapter yields correctly tagged, simulated events with project and person", async () => {
    for (const adapter of [copilotAdapter, chatgptAdapter, databricksAdapter] as ConnectorAdapter<any>[]) {
      const { records, simulated } = await adapter.fetchRaw();
      expect(simulated).toBe(true);
      expect(records.length).toBeGreaterThan(0);
      const ev = adapter.normalize(records[0], ORG, simulated);
      expect(ev.aiTool).toBe(adapter.aiTool);
      expect(ev.feedMode).toBe("simulated");
      expect(ev.person).toMatch(/@northwind\.example$/);
      expect(ev.clientId).toBe(ORG);
    }
  });

  it("scans observed content for sensitive data like gateway traffic", async () => {
    const { records } = await chatgptAdapter.fetchRaw();
    const events = records.map((r) => chatgptAdapter.normalize(r, ORG, true));
    expect(events.some((e) => e.flags.some((f) => f.category === "ssn"))).toBe(true);
  });

  it("keeps real token counts reported by the vendor", async () => {
    const { records } = await databricksAdapter.fetchRaw();
    const ev = databricksAdapter.normalize(records[0], ORG, true);
    expect(ev.inputTokens).toBe(records[0].input_tokens);
    expect(ev.outputTokens).toBe(records[0].output_tokens);
  });

  it("network-log discovery records who and when but no content and no cost", async () => {
    const { records } = await shadowAdapter.fetchRaw();
    const ev = shadowAdapter.normalize(records[0], ORG, true);
    expect(ev.aiTool).toBe("perplexity");
    expect(ev.costUsd).toBe(0);
    expect(ev.originalPrompt).toContain("content not visible");
  });

  it("refuses to run a real fetch without credentials instead of silently faking data", async () => {
    process.env.USE_MOCK_CHATGPT_DATA = "false";
    delete process.env.CHATGPT_COMPLIANCE_URL;
    await expect(chatgptAdapter.fetchRaw()).rejects.toThrow(/must be set/);
    delete process.env.USE_MOCK_CHATGPT_DATA;
  });
});

describe("estate aggregation and shadow AI detection", () => {
  it("syncing every source fills the estate; unregistered tools are flagged until registered", async () => {
    const results = await syncAllSources(ORG);
    expect(results.length).toBe(Object.keys(ADAPTERS).length);
    const events = await getEvents(ORG);
    expect(events.length).toBeGreaterThan(0);

    const before = await getEstate(ORG, true);
    expect(before.byTool.map((t) => t.aiTool).sort()).toEqual(["chatgpt", "databricks", "m365_copilot", "perplexity"]);
    expect(before.totals.unregistered).toBe(4);
    expect(before.byTool.every((t) => t.simulated && t.liveRequests === 0)).toBe(true);
    expect(before.byPerson!.length).toBeGreaterThan(0);

    const admin = await login("admin@northwind.test", "admin");
    const res = await assetsPOST(postRequest("/api/assets", ASSET, admin));
    expect(res.status).toBe(201);

    const after = await getEstate(ORG, false);
    expect(after.totals.unregistered).toBe(3);
    expect(after.unregistered.map((u) => u.aiTool)).not.toContain("chatgpt");
    expect(after.byPerson).toBeNull();
  });
});

describe("registry access control", () => {
  it("viewer cannot read the registry; auditor can read but not write; admin can write", async () => {
    const viewer = await login("v@northwind.test", "viewer");
    const auditor = await login("a@northwind.test", "auditor");
    const admin = await login("ad@northwind.test", "admin");

    expect((await assetsGET(getRequest("/api/assets", viewer))).status).toBe(403);
    expect((await assetsGET(getRequest("/api/assets", auditor))).status).toBe(200);
    expect((await assetsPOST(postRequest("/api/assets", ASSET, auditor))).status).toBe(403);
    expect((await assetsPOST(postRequest("/api/assets", ASSET, admin))).status).toBe(201);
  });

  it("validates input and ignores a client-supplied enforcement claim", async () => {
    const admin = await login("ad@northwind.test", "admin");
    expect((await assetsPOST(postRequest("/api/assets", { ...ASSET, aiTool: "nope" }, admin))).status).toBe(400);
    expect((await assetsPOST(postRequest("/api/assets", { ...ASSET, riskTier: "extreme" }, admin))).status).toBe(400);
    expect((await assetsPOST(postRequest("/api/assets", { name: "", aiTool: "chatgpt" }, admin))).status).toBe(400);
    const res = await assetsPOST(postRequest("/api/assets", { ...ASSET, enforcement: "enforce" }, admin));
    expect((await res.json()).asset.enforcement).toBe("observe");
  });

  it("is tenant-scoped: another organization cannot see or change these assets", async () => {
    const admin = await login("ad@northwind.test", "admin");
    const created = await (await assetsPOST(postRequest("/api/assets", ASSET, admin))).json();
    const other = await login("ad@other.test", "admin", "other-org");
    expect((await (await assetsGET(getRequest("/api/assets", other))).json()).assets).toHaveLength(0);
    const res = await assetPATCH(patch("/api/assets/x", { status: "suspended" }, other), { params: Promise.resolve({ id: created.asset.id }) });
    expect(res.status).toBe(404);
  });

  it("estate hides per-person detail from a viewer but shows it to an auditor", async () => {
    await syncAllSources(ORG);
    const viewer = await login("v@northwind.test", "viewer");
    const auditor = await login("a@northwind.test", "auditor");
    expect((await (await estateGET(getRequest("/api/estate", viewer))).json()).estate.byPerson).toBeNull();
    expect((await (await estateGET(getRequest("/api/estate", auditor))).json()).estate.byPerson.length).toBeGreaterThan(0);
  });

  it("only an admin can trigger a connector sync, and it is audited", async () => {
    const auditor = await login("a@northwind.test", "auditor");
    const admin = await login("ad@northwind.test", "admin");
    expect((await syncPOST(postRequest("/api/connectors/sync", {}, auditor))).status).toBe(403);
    const res = await syncPOST(postRequest("/api/connectors/sync", { tool: "databricks" }, admin));
    expect(res.status).toBe(200);
    expect((await syncPOST(postRequest("/api/connectors/sync", { tool: "claude" }, admin))).status).toBe(400);
    const audit = await listAudit({ limit: 20, clientId: ORG });
    expect(audit.map((a) => a.action)).toContain("connector.sync");
  });
});

describe("kill switch", () => {
  it("suspending a Claude asset blocks gateway calls for that project only, and reinstating restores them", async () => {
    const admin = await login("ad@northwind.test", "admin");
    const { rawKey } = await (await createKeyPOST(postRequest("/api/keys", { clientId: ORG, label: "ks" }))).json();
    const asset = (
      await (
        await assetsPOST(postRequest("/api/assets", { name: "Claude — Atlas", aiTool: "claude", project: "Atlas", riskTier: "high" }, admin))
      ).json()
    ).asset;
    const call = (project: string) =>
      processPOST(
        postRequest(
          "/api/process",
          { agentId: "a1", source: "custom_agent", project, person: "Hannah Brooks", prompt: "Write a three-sentence product description for a stainless steel water bottle that keeps drinks cold" },
          { "x-api-key": rawKey }
        )
      );

    expect((await call("Atlas")).status).toBe(200);
    const events = await getEvents(ORG);
    expect(events[0].aiTool).toBe("claude");
    expect(events[0].project).toBe("Atlas");
    expect(events[0].feedMode).toBe("live");

    const suspend = await assetPATCH(patch("/api/assets/x", { status: "suspended" }, admin), { params: Promise.resolve({ id: asset.id }) });
    expect(suspend.status).toBe(200);

    const blocked = await call("Atlas");
    expect(blocked.status).toBe(403);
    expect((await blocked.json()).decision).toBe("BLOCK");
    expect((await call("Beacon")).status).toBe(200);

    await assetPATCH(patch("/api/assets/x", { status: "approved" }, admin), { params: Promise.resolve({ id: asset.id }) });
    expect((await call("Atlas")).status).toBe(200);

    const actions = (await listAudit({ limit: 50, clientId: ORG })).map((a) => a.action);
    expect(actions).toContain("asset.suspend");
    expect(actions).toContain("asset.reinstate");
  });
});
