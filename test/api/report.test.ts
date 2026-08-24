import { describe, it, expect } from "vitest";
import { POST } from "@/app/api/report/route";
import { postRequest } from "../helpers";
import { getEvents } from "@/lib/db";

describe("POST /api/report (Pattern B, step 2)", () => {
  it("returns 400 when prompt, response, or tier is missing", async () => {
    const res = await POST(postRequest("/api/report", { agentId: "a1" }));
    expect(res.status).toBe(400);
  });

  it("regression test: returns 400 when inputTokens/outputTokens are missing, instead of silently logging costUsd: null", async () => {
    // This is the exact bug found while manually testing Pattern B earlier —
    // a request with no token counts used to silently produce a null-cost
    // event instead of being rejected. This test exists so it can never
    // regress silently again.
    const res = await POST(
      postRequest("/api/report", {
        requestToken: "x",
        agentId: "a1",
        model: "claude-sonnet-5",
        tier: "sonnet",
        prompt: "test",
        response: "test response",
      })
    );
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toMatch(/inputTokens and outputTokens/i);
  });

  it("returns 400 when token counts are present but not numbers", async () => {
    const res = await POST(
      postRequest("/api/report", {
        requestToken: "x",
        agentId: "a1",
        model: "claude-sonnet-5",
        tier: "sonnet",
        prompt: "test",
        response: "test response",
        inputTokens: "50", // string, not a number — must be rejected the same as missing
        outputTokens: 30,
      })
    );
    expect(res.status).toBe(400);
  });

  it("logs a correctly-costed event for a valid report", async () => {
    const res = await POST(
      postRequest("/api/report", {
        requestToken: "x",
        agentId: "a1",
        model: "claude-sonnet-5",
        tier: "sonnet",
        prompt: "test prompt",
        response: "test response",
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
      })
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("logged");
    // Sonnet at $2/$10 per million: 1M in + 1M out = $12 exactly
    expect(data.event.costUsd).toBeCloseTo(12, 6);
  });

  it("flags sensitive data in the reported response", async () => {
    const res = await POST(
      postRequest("/api/report", {
        requestToken: "x",
        agentId: "a1",
        model: "claude-haiku-4-5-20251001",
        tier: "haiku",
        prompt: "summarize the ticket",
        response: "Customer email is jane@example.com, ticket resolved.",
        inputTokens: 50,
        outputTokens: 30,
      })
    );
    const data = await res.json();
    expect(data.event.flags.some((f: { category: string }) => f.category === "email")).toBe(true);
  });

  it("flags destructive actions in the reported response", async () => {
    const res = await POST(
      postRequest("/api/report", {
        requestToken: "x",
        agentId: "a1",
        model: "claude-sonnet-5",
        tier: "sonnet",
        prompt: "clean up the branch",
        response: "Ran git push origin main --force to overwrite the remote.",
        inputTokens: 50,
        outputTokens: 30,
      })
    );
    const data = await res.json();
    expect(data.event.actionFlags.some((f: { category: string }) => f.category === "force_push")).toBe(true);
  });

  it("persists the event so it's retrievable via the event store", async () => {
    await POST(
      postRequest("/api/report", {
        requestToken: "x",
        agentId: "persistence-test-agent",
        model: "claude-sonnet-5",
        tier: "sonnet",
        prompt: "test",
        response: "test",
        inputTokens: 10,
        outputTokens: 10,
      })
    );
    const events = await getEvents();
    expect(events.some((e) => e.agentId === "persistence-test-agent")).toBe(true);
  });
});
