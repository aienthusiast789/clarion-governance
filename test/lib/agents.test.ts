import { describe, it, expect } from "vitest";
import { resolveOrRegisterAgent, listAgents, getAgent, updateAgent } from "@/lib/agents";

describe("Agent registry — Phase 1", () => {
  it("auto-registers a previously-unseen agentId with safe defaults", async () => {
    const agent = await resolveOrRegisterAgent("client-a", "new-agent");
    expect(agent.agentId).toBe("new-agent");
    expect(agent.clientId).toBe("client-a");
    expect(agent.status).toBe("active");
    expect(agent.environment).toBe("production");
    // Spec business rule: "Agent spawning is denied by default unless explicitly enabled"
    expect(agent.canSpawn).toBe(false);
  });

  it("returns the SAME agent record on a second call — does not re-register", async () => {
    const first = await resolveOrRegisterAgent("client-b", "repeat-agent");
    const second = await resolveOrRegisterAgent("client-b", "repeat-agent");
    expect(second.createdAt).toBe(first.createdAt);
  });

  it("scopes agents per client — same agentId under different clients are different agents", async () => {
    const a = await resolveOrRegisterAgent("client-x", "shared-name");
    const b = await resolveOrRegisterAgent("client-y", "shared-name");
    expect(a.clientId).toBe("client-x");
    expect(b.clientId).toBe("client-y");

    const listX = await listAgents("client-x");
    const listY = await listAgents("client-y");
    expect(listX.some((ag) => ag.agentId === "shared-name")).toBe(true);
    expect(listY.some((ag) => ag.agentId === "shared-name")).toBe(true);
    expect(listX.length).toBe(1);
    expect(listY.length).toBe(1);
  });

  it("getAgent returns null for an agent that has never been resolved", async () => {
    const agent = await getAgent("client-c", "never-seen");
    expect(agent).toBeNull();
  });

  it("updateAgent changes fields and returns the updated record", async () => {
    await resolveOrRegisterAgent("client-d", "updatable-agent");
    const updated = await updateAgent("client-d", "updatable-agent", {
      status: "suspended",
      canSpawn: true,
      budgetLimitUsd: 50,
    });
    expect(updated).not.toBeNull();
    expect(updated!.status).toBe("suspended");
    expect(updated!.canSpawn).toBe(true);
    expect(updated!.budgetLimitUsd).toBe(50);
  });

  it("updateAgent returns null for a nonexistent agent, rather than silently creating one", async () => {
    const result = await updateAgent("client-e", "does-not-exist", { status: "retired" });
    expect(result).toBeNull();
  });
});
