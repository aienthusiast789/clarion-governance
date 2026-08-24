import { describe, it, expect } from "vitest";
import { evaluateCacheEligibility, MIN_CACHEABLE_TOKENS, calculateBreakevenItems } from "@/lib/cacheAdvisor";

describe("evaluateCacheEligibility", () => {
  it("marks a short block as ineligible — regression test for the real bug this caught", () => {
    // This is the exact bug found while building the caching feature: every
    // template was originally under 1,024 tokens and silently never cached.
    const shortBlock = "You are a helpful assistant.";
    const result = evaluateCacheEligibility(shortBlock);
    expect(result.eligible).toBe(false);
    expect(result.estimatedTokens).toBeLessThan(MIN_CACHEABLE_TOKENS);
  });

  it("marks a block at or above 1,024 tokens as eligible", () => {
    const longBlock = "a".repeat(MIN_CACHEABLE_TOKENS * 4 + 100); // ~4 chars/token estimate
    const result = evaluateCacheEligibility(longBlock);
    expect(result.eligible).toBe(true);
  });

  it("the eligibility boundary is exactly the documented Anthropic minimum", () => {
    expect(MIN_CACHEABLE_TOKENS).toBe(1024);
  });
});

describe("calculateBreakevenItems", () => {
  it("matches the verified break-even figure (~1.39, i.e. 2 items)", () => {
    const breakeven = calculateBreakevenItems();
    expect(breakeven).toBeCloseTo(1.39, 1);
  });
});
