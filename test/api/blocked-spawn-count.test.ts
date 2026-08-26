import { describe, it, expect } from "vitest";
import { POST as processPOST } from "@/app/api/process/route";
import { postRequest } from "../helpers";
import { getStats } from "@/lib/db";

describe("Subagent spawn blocking is actually recorded (regression test)", () => {
  it("a blocked spawn increments getStats().blockedSpawnCount", async () => {
    // This is the exact bug found via the live dashboard: blocked spawns
    // were never written anywhere, so this count could never be anything
    // but 0. Build a chain past the default depth cap of 3 and confirm
    // the count actually reflects the block.
    const root = await processPOST(
      postRequest("/api/process", { prompt: "a normal enough root request here", agentId: "regression-test", source: "custom_agent" })
    );
    const rootData = await root.json();
    let parentId = rootData.event.id;

    let lastStatus = "";
    for (let i = 0; i < 5; i++) {
      const res = await processPOST(
        postRequest("/api/process", {
          prompt: `subtask ${i}: investigate independently`,
          agentId: "regression-test",
          source: "custom_agent",
          parentRequestId: parentId,
        })
      );
      const data = await res.json();
      lastStatus = data.status;
      if (data.status === "spawn_blocked") break;
      parentId = data.event.id;
    }

    expect(lastStatus).toBe("spawn_blocked");

    const stats = await getStats();
    expect(stats.blockedSpawnCount).toBeGreaterThanOrEqual(1);
  });

  it("blockedSpawnCount is 0 when no spawn has ever been blocked", async () => {
    await processPOST(
      postRequest("/api/process", { prompt: "a completely unrelated, ordinary request here", agentId: "no-block-test", source: "custom_agent" })
    );
    const stats = await getStats();
    expect(stats.blockedSpawnCount).toBe(0);
  });
});
