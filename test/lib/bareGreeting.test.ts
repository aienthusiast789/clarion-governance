import { describe, it, expect } from "vitest";
import { checkClarity } from "@/lib/clarity";

describe("Bare greeting detection (regression test for a real reported bug)", () => {
  it("catches the exact reported bug: 'Hi , help me' with a stray space before the comma", async () => {
    // This is the exact case a user hit live: the stray space made the
    // prompt tokenize to 4 words instead of 3, skipping the deterministic
    // <=3-word check and falling through to the LLM judge — which, per
    // its own instructions not to flag brevity alone, let a genuinely
    // task-free greeting through and spent a real model call on it.
    const result = await checkClarity("Hi , help me");
    expect(result.ambiguous).toBe(true);
    expect(result.reason).toContain("bare greeting");
  });

  it("still catches the plain version without the stray space", async () => {
    const result = await checkClarity("Hi, help me");
    expect(result.ambiguous).toBe(true);
  });

  it("catches other bare-greeting phrasings", async () => {
    for (const prompt of ["help me", "help me please", "can you help me please", "Hi! Can you help?"]) {
      const result = await checkClarity(prompt);
      expect(result.ambiguous, `expected "${prompt}" to be flagged ambiguous`).toBe(true);
    }
  });

  it("regression test for the false positive found while building this fix: does NOT block real requests that happen to contain the phrase 'help me'", async () => {
    // A naive substring check for "help me" would incorrectly block this
    // — it has genuine, specific content, it just also happens to say
    // "please help me" as a normal courtesy opener. Caught and fixed
    // before shipping by anchoring the pattern to the whole prompt.
    const result = await checkClarity("please help me debug this Python function that raises a KeyError");
    expect(result.ambiguous).toBe(false);
  });

  it("does not block other genuinely detailed requests containing 'help'", async () => {
    const result = await checkClarity(
      "Can you help me understand how OAuth token refresh works in a multi-tenant application?"
    );
    expect(result.ambiguous).toBe(false);
  });
});
