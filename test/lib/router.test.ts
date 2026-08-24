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
});
