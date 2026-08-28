import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { callClaude, callClaudeWithCaching } from "@/lib/claude";

describe("usage.speed capture — read from Claude's real response, never inferred", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.ANTHROPIC_API_KEY;
  });

  it("mock mode never sets speed — there's no real API response to read it from", async () => {
    const result = await callClaude("claude-sonnet-5", "system", "hello");
    expect(result.mocked).toBe(true);
    expect(result.speed).toBeUndefined();
  });

  it("mock mode (caching path) never sets speed either", async () => {
    const result = await callClaudeWithCaching("claude-sonnet-5", "a".repeat(5000), "<input>hello</input>");
    expect(result.mocked).toBe(true);
    expect(result.speed).toBeUndefined();
  });

  it("live mode reads speed directly from a real-shaped API response", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    vi.spyOn(global, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        content: [{ type: "text", text: "hi" }],
        usage: { input_tokens: 10, output_tokens: 5, speed: "fast" },
      }),
    } as Response);

    const result = await callClaude("claude-opus-5", "system", "hello");
    expect(result.speed).toBe("fast");
  });

  it("live mode correctly reports undefined speed when Anthropic's response doesn't include it", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    vi.spyOn(global, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        content: [{ type: "text", text: "hi" }],
        usage: { input_tokens: 10, output_tokens: 5 }, // no speed field — the realistic case, since we never request fast mode
      }),
    } as Response);

    const result = await callClaude("claude-sonnet-5", "system", "hello");
    expect(result.speed).toBeUndefined();
  });
});
