import { describe, it, expect } from "vitest";
import { POST as checkPOST } from "@/app/api/check/route";
import { POST as reportPOST } from "@/app/api/report/route";
import { postRequest } from "../helpers";
import { getEvents } from "@/lib/db";

describe("Pattern B full flow: /api/check -> client's own model call -> /api/report", () => {
  it("a real client can complete the full round trip and see the event logged", async () => {
    // Step 1: client asks whether to proceed
    const checkRes = await checkPOST(
      postRequest("/api/check", {
        agentId: "pattern-b-flow-test",
        prompt: "Rewrite this email to sound more professional and concise, preserving the Friday deadline",
      })
    );
    const checkData = await checkRes.json();
    expect(checkData.status).toBe("proceed");
    expect(checkData.router.tier).toBeDefined();

    // Step 2: client makes their OWN model call here (simulated — this is
    // exactly the point of Pattern B, the client's model traffic never
    // touches this service). We fabricate a plausible response and token count.
    const simulatedResponse = "Hi team, the report is on track for Friday. Let me know if anything changes.";
    const simulatedInputTokens = 42;
    const simulatedOutputTokens = 18;

    // Step 3: client reports back what happened
    const reportRes = await reportPOST(
      postRequest("/api/report", {
        requestToken: checkData.requestToken,
        agentId: "pattern-b-flow-test",
        model: checkData.router.model,
        tier: checkData.router.tier,
        prompt: checkData.optimizedPrompt,
        response: simulatedResponse,
        inputTokens: simulatedInputTokens,
        outputTokens: simulatedOutputTokens,
      })
    );
    expect(reportRes.status).toBe(200);
    const reportData = await reportRes.json();
    expect(reportData.status).toBe("logged");

    // Confirm it actually landed in the shared event store, same as any Pattern A event would
    const events = await getEvents();
    const logged = events.find((e) => e.agentId === "pattern-b-flow-test");
    expect(logged).toBeDefined();
    expect(logged?.inputTokens).toBe(simulatedInputTokens);
    expect(logged?.outputTokens).toBe(simulatedOutputTokens);
    expect(logged?.router.tier).toBe(checkData.router.tier);
  });

  it("an ambiguous prompt never reaches step 2 — no event is logged for it", async () => {
    const checkRes = await checkPOST(postRequest("/api/check", { agentId: "pattern-b-blocked-test", prompt: "fix it" }));
    const checkData = await checkRes.json();
    expect(checkData.status).toBe("clarification_needed");

    const events = await getEvents();
    expect(events.some((e) => e.agentId === "pattern-b-blocked-test")).toBe(false);
  });
});
