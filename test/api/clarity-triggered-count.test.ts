import { describe, it, expect } from "vitest";
import { POST as processPOST } from "@/app/api/process/route";
import { postRequest } from "../helpers";
import { getStats } from "@/lib/db";

describe("Clarity-triggered count is actually recorded (regression test for a real reported bug)", () => {
  it("a clarity block increments getStats().clarityTriggered", async () => {
    // This is the exact bug reported live: 40 real requests sent, several
    // genuinely ambiguous, but the dashboard showed "Clarity Triggered: 0"
    // every time — because a blocked request never reached addEvent(), the
    // same structural bug already found once for blocked subagent spawns.
    const res = await processPOST(postRequest("/api/process", { prompt: "help me", agentId: "clarity-stat-test", source: "custom_agent" }));
    const data = await res.json();
    expect(data.status).toBe("clarification_needed");

    const stats = await getStats();
    expect(stats.clarityTriggered).toBeGreaterThanOrEqual(1);
  });

  it("clarityTriggered is 0 when nothing has actually been blocked", async () => {
    const res = await processPOST(
      postRequest("/api/process", {
        prompt: "Write a three-sentence product description for a stainless steel water bottle",
        agentId: "clarity-stat-test-2",
        source: "custom_agent",
      })
    );
    const data = await res.json();
    expect(data.status).toBe("completed");

    const stats = await getStats();
    expect(stats.clarityTriggered).toBe(0);
  });
});
