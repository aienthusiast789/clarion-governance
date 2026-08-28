import { describe, it, expect } from "vitest";
import { POST as reportPOST } from "@/app/api/report/route";
import { postRequest } from "../helpers";
import { calculateSessionRuntimeCost } from "@/lib/pricing";

describe("Session runtime cost — sourced from Anthropic's real session data, not approximated", () => {
  it("matches Anthropic's own published worked example exactly: 1 hour = $0.08", () => {
    // From platform.claude.com/docs/en/about-claude/pricing#worked-example:
    // "Session runtime | 1.0 hour × $0.08 | $0.08"
    expect(calculateSessionRuntimeCost(3600)).toBe(0.08);
  });

  it("a report with no sessionActiveSeconds behaves exactly as before (no regression)", async () => {
    const res = await reportPOST(
      postRequest("/api/report", {
        requestToken: "x",
        agentId: "a1",
        model: "claude-sonnet-5",
        tier: "sonnet",
        prompt: "test",
        response: "test response",
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
      })
    );
    const data = await res.json();
    expect(data.event.costUsd).toBeCloseTo(12, 6); // pure token cost, unchanged
    expect(data.event.sessionActiveSeconds).toBeUndefined();
    expect(data.event.sessionRuntimeCostUsd).toBeUndefined();
  });

  it("a report WITH sessionActiveSeconds adds runtime cost on top of token cost", async () => {
    // Reproduces Anthropic's exact worked example: Opus 5, 50k in, 15k out, 1 hour session
    const res = await reportPOST(
      postRequest("/api/report", {
        requestToken: "x",
        agentId: "a1",
        model: "claude-opus-4-8",
        tier: "opus",
        prompt: "test",
        response: "test response",
        inputTokens: 50_000,
        outputTokens: 15_000,
        sessionActiveSeconds: 3600,
      })
    );
    const data = await res.json();
    // Anthropic's worked example total: $0.25 (input) + $0.375 (output) + $0.08 (runtime) = $0.705
    expect(data.event.costUsd).toBeCloseTo(0.705, 6);
    expect(data.event.sessionActiveSeconds).toBe(3600);
    expect(data.event.sessionRuntimeCostUsd).toBe(0.08);
  });

  it("rejects a negative sessionActiveSeconds — can't be a real duration", async () => {
    const res = await reportPOST(
      postRequest("/api/report", {
        requestToken: "x",
        agentId: "a1",
        model: "claude-sonnet-5",
        tier: "sonnet",
        prompt: "test",
        response: "test",
        inputTokens: 10,
        outputTokens: 10,
        sessionActiveSeconds: -5,
      })
    );
    expect(res.status).toBe(400);
  });

  it("rejects a non-numeric sessionActiveSeconds", async () => {
    const res = await reportPOST(
      postRequest("/api/report", {
        requestToken: "x",
        agentId: "a1",
        model: "claude-sonnet-5",
        tier: "sonnet",
        prompt: "test",
        response: "test",
        inputTokens: 10,
        outputTokens: 10,
        sessionActiveSeconds: "not a number",
      })
    );
    expect(res.status).toBe(400);
  });
});
