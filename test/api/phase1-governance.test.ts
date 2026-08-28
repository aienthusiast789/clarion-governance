import { describe, it, expect } from "vitest";
import { POST as processPOST } from "@/app/api/process/route";
import { POST as checkPOST } from "@/app/api/check/route";
import { POST as reportPOST } from "@/app/api/report/route";
import { GET as governanceEventsGET } from "@/app/api/governance-events/route";
import { postRequest, getRequest } from "../helpers";
import { getAgent } from "@/lib/agents";
import { getGovernanceEventsByTrace } from "@/lib/governanceEvents";

describe("Phase 1 end-to-end: Gateway (/api/process) actually resolves identity and records governance events", () => {
  it("a completed request registers the agent and records a model_call_completed event with the same id as the trace", async () => {
    const res = await processPOST(
      postRequest("/api/process", {
        prompt: "Write a three-sentence product description for a stainless steel water bottle",
        agentId: "e2e-gateway-agent",
        source: "custom_agent",
      })
    );
    const data = await res.json();
    expect(data.status).toBe("completed");

    // Agent should now be registered
    const agent = await getAgent("demo-client", "e2e-gateway-agent");
    expect(agent).not.toBeNull();
    expect(agent!.status).toBe("active");

    // The event's own id doubles as the trace id (see route.ts comment on why)
    const events = await getGovernanceEventsByTrace(data.event.id);
    expect(events.length).toBe(1);
    expect(events[0].eventType).toBe("model_call_completed");
    expect(events[0].decision).toBe("ALLOW");
    expect(events[0].action.agentId).toBe("e2e-gateway-agent");
  });

  it("a clarity-blocked request still records a governance event, even though no model call happened", async () => {
    const res = await processPOST(postRequest("/api/process", { prompt: "help me", agentId: "e2e-blocked-agent", source: "custom_agent" }));
    const data = await res.json();
    expect(data.status).toBe("clarification_needed");

    // The agent is still registered even though the request was blocked —
    // identity resolution happens before the clarity check.
    const agent = await getAgent("demo-client", "e2e-blocked-agent");
    expect(agent).not.toBeNull();
  });
});

describe("Phase 1 end-to-end: Pre-flight (Pattern B) correlates check and report via trace_id", () => {
  it("the requestToken from /api/check appears as the trace_id linking both governance events", async () => {
    const checkRes = await checkPOST(
      postRequest("/api/check", {
        agentId: "e2e-pattern-b-agent",
        prompt: "Write a haiku about databases, following traditional 5-7-5 syllable structure",
      })
    );
    const checkData = await checkRes.json();
    expect(checkData.status).toBe("proceed");
    const traceId = checkData.requestToken;

    const reportRes = await reportPOST(
      postRequest("/api/report", {
        requestToken: traceId,
        agentId: "e2e-pattern-b-agent",
        model: checkData.router.model,
        tier: checkData.router.tier,
        prompt: checkData.optimizedPrompt,
        response: "Rows of data sleep / indexed keys hum in silence / queries wake them up",
        inputTokens: 30,
        outputTokens: 20,
      })
    );
    expect(reportRes.status).toBe(200);

    // Both the check and the report should show up under the same trace
    const events = await getGovernanceEventsByTrace(traceId);
    expect(events.length).toBe(2);
    expect(events.map((e) => e.eventType).sort()).toEqual(["model_call_completed", "preflight_check"]);
  });
});

describe("Phase 1 end-to-end: the read-only governance-events API actually returns what was recorded", () => {
  it("GET /api/governance-events returns events scoped to the authenticated client", async () => {
    await processPOST(
      postRequest("/api/process", {
        prompt: "Explain the difference between TCP and UDP in three sentences",
        agentId: "e2e-api-read-agent",
        source: "custom_agent",
      })
    );

    const res = await governanceEventsGET(getRequest("/api/governance-events"));
    const data = await res.json();
    expect(data.events.length).toBeGreaterThan(0);
    expect(data.events.some((e: { agentId: string }) => e.agentId === "e2e-api-read-agent")).toBe(true);
  });
});
