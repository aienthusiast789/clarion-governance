import { describe, it, expect } from "vitest";
import { routeRequest } from "@/lib/router";

describe("routeRequest", () => {
  it("routes short, low-complexity requests to haiku at low effort", () => {
    const decision = routeRequest("Rewrite this email to sound more professional and concise");
    expect(decision.tier).toBe("haiku");
    expect(decision.effort).toBe("low");
  });

  it("routes complex multi-signal requests to opus at high effort", () => {
    const decision = routeRequest(
      "Refactor this authentication module to fix the security vulnerability, debug the root cause of the race condition, and design a system for token rotation"
    );
    expect(decision.tier).toBe("opus");
    expect(["xhigh", "max"]).toContain(decision.effort);
  });

  it("routes moderate requests to sonnet by default", () => {
    const decision = routeRequest("Write a short paragraph about the history of the printing press");
    expect(decision.tier).toBe("sonnet");
  });

  it("never sends an effort level outside the documented Anthropic scale", () => {
    const prompts = ["hi", "translate this to French", "architect a distributed system for real-time analytics"];
    for (const p of prompts) {
      const decision = routeRequest(p);
      expect(["low", "medium", "high", "xhigh", "max"]).toContain(decision.effort);
    }
  });

  it("always returns a numeric score and a non-empty reason", () => {
    const decision = routeRequest("summarize this document for me please");
    expect(typeof decision.score).toBe("number");
    expect(decision.reason.length).toBeGreaterThan(0);
    expect(decision.effortReason.length).toBeGreaterThan(0);
  });

  it("a long list of simple, repetitive items does not get pushed toward Opus by sheer length alone", () => {
    const items = Array.from({ length: 40 }, (_, i) => `${i + 1}. customer${i + 1}@example.com`).join("\n");
    const decision = routeRequest(`Capitalize the domain part of each of these email addresses:\n${items}`);
    // Long (>120 words once you count 40 numbered lines), but genuinely
    // simple — no code, no complexity keywords, just bulk repetition.
    // Before this fix, sheer length alone contributed the same score
    // regardless of what the length was actually made of.
    expect(decision.tier).not.toBe("opus");
  });

  it("regression guard: a long list that ALSO contains a genuine complexity signal is not incorrectly downgraded — the bulk-data exception only applies when there's truly no complexity signal present", () => {
    const items = Array.from({ length: 40 }, (_, i) => `${i + 1}. service-${i + 1}`).join("\n");
    const decision = routeRequest(
      `Refactor this list of services to fix the security vulnerability affecting each one, and design a system for safe rollout:\n${items}`
    );
    expect(decision.tier).toBe("opus");
  });
});

describe("Router — context-window fit check (a request scoring low-complexity must still fit inside the tier it's routed to)", () => {
  it("a genuinely huge but low-complexity request is NOT routed to Haiku, even though its complexity score alone would qualify", () => {
    // estimateTokens (lib/pricing.ts) is character-length / 4, NOT the
    // word-count-based heuristic used internally for the complexity score
    // — a real distinction worth getting right, since an earlier version
    // of this exact test used the wrong formula and silently failed to
    // exceed the threshold at all. 250,000 repetitions of "word " is
    // ~1.25M characters, comfortably over the 800K characters (~200K
    // tokens) needed to exceed Haiku's context window.
    const hugePrompt = "rewrite and summarize this: " + "word ".repeat(250_000);
    const decision = routeRequest(hugePrompt);
    expect(decision.score).toBeLessThanOrEqual(-1); // confirms it WOULD have qualified for Haiku by complexity alone
    expect(decision.tier).not.toBe("haiku"); // but the context-window guard should have redirected it
    expect(decision.tier).toBe("sonnet");
    expect(decision.reason).toContain("context window");
  });

  it("regression guard: a normal-sized low-complexity request still correctly routes to Haiku — the fix doesn't over-apply", () => {
    const normalPrompt = "rewrite and summarize this short note";
    const decision = routeRequest(normalPrompt);
    expect(decision.score).toBeLessThanOrEqual(-1);
    expect(decision.tier).toBe("haiku");
  });
});
