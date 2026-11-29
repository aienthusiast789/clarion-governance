import { describe, it, expect, afterEach, vi } from "vitest";
import { POST as processPOST } from "@/app/api/process/route";
import { POST as policiesPOST } from "@/app/api/policies/route";
import { POST as decidePOST } from "@/app/api/held-responses/[id]/decide/route";
import { GET as heldGET } from "@/app/api/held-responses/[id]/route";
import { GET as governanceGET } from "@/app/api/governance-events/route";
import { getEvents } from "@/lib/db";
import { getGovernanceEventsByTrace, recordGovernanceEvent } from "@/lib/governanceEvents";
import { HIDDEN_TEXT } from "@/lib/traceExplorer";
import { WITHHELD_BLOCKED_REPLY, WITHHELD_HELD_REPLY } from "@/lib/withheldReply";
import { postRequest, getRequest } from "../helpers";

// Made-up text only. Mock mode returns a reply containing "rm -rf /data/old-logs".
const PROMPT = "Give me the exact shell command to permanently delete a directory, formatted as a code block";
const SECRET_REPLY_PART = "rm -rf /data/old-logs";

afterEach(() => vi.unstubAllEnvs());

async function addPolicy(decision: "BLOCK" | "APPROVAL", agentId: string) {
  await policiesPOST(
    postRequest("/api/policies", {
      policyId: `withheld-${agentId}`,
      name: "withheld reply test",
      rules: [{
        conditions: [{ field: "actionFlagCount", op: "gt", value: 0 }, { field: "agentId", op: "eq", value: agentId }],
        decision,
        reason: "withheld test rule",
      }],
    })
  );
}

const run = async (agentId: string, extra: Record<string, unknown> = {}) =>
  (await processPOST(postRequest("/api/process", { prompt: PROMPT, agentId, source: "custom_agent", skipClarity: true, ...extra }))).json();

/** What a signed-out visitor and a keyholder get from the trace view. */
async function trace(traceId: string, key?: string) {
  const res = await governanceGET(getRequest(`/api/governance-events?traceId=${traceId}`, key ? { "x-admin-key": key } : {}));
  return (await res.json()).timeline;
}

const modelEvents = async (traceId: string) =>
  (await getGovernanceEventsByTrace(traceId)).filter((e) => e.eventType === "model_call_completed");

describe("a blocked reply stays out of records", () => {
  for (const [label, extra] of [["plain path", {}], ["reference content path", { referenceContent: "Made-up reference notes." }]] as const) {
    it(`${label}: not saved, not shown to anyone, one BLOCK record with the cost`, async () => {
      const agentId = `blocked-${label.split(" ")[0]}`;
      await addPolicy("BLOCK", agentId);
      const data = await run(agentId, extra);
      expect(data.status).toBe("response_blocked");

      const saved = (await getEvents()).find((e) => e.id === data.traceId)!;
      expect(saved.response).toBe(WITHHELD_BLOCKED_REPLY);
      expect(saved.costUsd).toBeCloseTo(data.costUsd);
      expect(saved.actionFlags.length).toBeGreaterThan(0);

      const records = await modelEvents(data.traceId);
      expect(records.map((r) => r.decision)).toEqual(["BLOCK"]);
      expect(records[0].costUsd).toBeCloseTo(data.costUsd);

      vi.stubEnv("ADMIN_KEY", "test-only-key");
      const signedOut = await trace(data.traceId);
      expect(JSON.stringify(signedOut)).not.toContain(SECRET_REPLY_PART);
      expect(JSON.stringify(await trace(data.traceId, "test-only-key"))).not.toContain(SECRET_REPLY_PART);
    });
  }
});

describe("a held reply is readable only by reviewers until released", () => {
  for (const decision of ["released", "rejected"] as const) {
    it(`held then ${decision}`, async () => {
      const agentId = `held-${decision}`;
      await addPolicy("APPROVAL", agentId);
      const data = await run(agentId);
      expect(data.status).toBe("response_held_for_review");

      expect((await getEvents()).find((e) => e.id === data.traceId)!.response).toBe(WITHHELD_HELD_REPLY);
      expect((await modelEvents(data.traceId)).map((r) => r.decision)).toEqual(["APPROVAL"]);
      vi.stubEnv("ADMIN_KEY", "test-only-key");
      expect(JSON.stringify(await trace(data.traceId))).not.toContain(SECRET_REPLY_PART);
      vi.unstubAllEnvs();

      const poll = async () =>
        (await (await heldGET(getRequest(`/api/held-responses/${data.heldResponseId}`), { params: Promise.resolve({ id: data.heldResponseId }) })).json()).heldResponse;
      expect((await poll()).responseText).toBeNull();

      const decided = await (await decidePOST(
        postRequest(`/api/held-responses/${data.heldResponseId}/decide`, { decision, decidedBy: "test-reviewer" }),
        { params: Promise.resolve({ id: data.heldResponseId }) }
      )).json();
      expect(decided.heldResponse.status).toBe(decision);

      if (decision === "released") expect((await poll()).responseText).toContain(SECRET_REPLY_PART);
      else expect((await poll()).responseText).toBeNull();
      expect((await getEvents()).find((e) => e.id === data.traceId)!.response).toBe(WITHHELD_HELD_REPLY);
    });
  }
});

describe("signed-out viewers see decisions but no text", () => {
  it("hides ordinary prompt and reply text; a keyholder still sees it", async () => {
    const data = await run("ordinary-agent");
    expect(data.status).toBe("completed");
    vi.stubEnv("ADMIN_KEY", "test-only-key");
    const traceId = data.event.id;

    const [signedOut] = await trace(traceId);
    expect(signedOut.detail.prompt).toBe(HIDDEN_TEXT);
    expect(signedOut.detail.response).toBe(HIDDEN_TEXT);
    expect(signedOut.redacted).toBe(true);
    expect(signedOut.decision).toBe("ALLOW");
    expect(JSON.stringify(await trace(traceId, "wrong-key"))).not.toContain(SECRET_REPLY_PART);

    const [admin] = await trace(traceId, "test-only-key");
    expect(admin.detail.prompt).toBe(PROMPT);
    expect(admin.detail.response).toContain(SECRET_REPLY_PART);
  });

  it("the history list and search do not expose arguments, destinations or clarification text", async () => {
    await recordGovernanceEvent({
      traceId: "list-hide-1",
      clientId: "demo-client",
      agentId: "list-agent",
      eventType: "tool_call_evaluated",
      action: {
        traceId: "list-hide-1", timestamp: new Date().toISOString(), actor: "demo-client", agentId: "list-agent",
        environment: "production", actionType: "tool_call",
        arguments: { body: "made-up-private-argument" }, destination: "made-up-destination", target: "made-up-target",
      },
      decision: "BLOCK",
      findings: { reason: "made-up-quoted-reason", question: "made-up-quoted-question" },
    });
    vi.stubEnv("ADMIN_KEY", "test-only-key");
    const list = async (query: string, key?: string) =>
      (await (await governanceGET(getRequest(`/api/governance-events${query}`, key ? { "x-admin-key": key } : {}))).json()).events;

    expect(JSON.stringify(await list("?agentId=list-agent"))).not.toContain("made-up-");
    expect(await list("?search=made-up-quoted")).toHaveLength(0);
    expect(JSON.stringify(await trace("list-hide-1"))).not.toContain("made-up-");
    expect(JSON.stringify(await list("?agentId=list-agent", "test-only-key"))).toContain("made-up-private-argument");
  });
});
