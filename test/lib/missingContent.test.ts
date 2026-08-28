import { describe, it, expect } from "vitest";
import { checkClarity } from "@/lib/clarity";

describe("Attachment referenced but not provided", () => {
  it("blocks when an attachment is referenced with nothing provided", async () => {
    const cases = [
      "Summarize the attached document",
      "What does this PDF say about the refund policy?",
      "Based on the spreadsheet I uploaded, calculate the totals",
      "Can you review the attached file and give feedback?",
    ];
    for (const prompt of cases) {
      const result = await checkClarity(prompt);
      expect(result.ambiguous, `expected "${prompt}" to be blocked`).toBe(true);
      expect(result.reason).toContain("attachment");
    }
  });

  it("does NOT block when referenceContent is genuinely provided", async () => {
    const result = await checkClarity(
      "Summarize the attached document",
      "Refund policy: customers may request a refund within 30 days of purchase for any reason."
    );
    expect(result.ambiguous).toBe(false);
  });

  it("regression test: does NOT block when content is pasted inline, even at exactly 29 words — the precise case a raw word-count threshold got wrong during prototyping", async () => {
    const prompt =
      "Summarize this document: Refund Policy Reference. Customers may request a full refund within 30 days of purchase for any reason whatsoever, no questions asked, per company standard practice guidelines.";
    const result = await checkClarity(prompt);
    expect(result.ambiguous).toBe(false);
  });
});

describe("Code review requested but no code present", () => {
  it("blocks when code review is requested with no code anywhere", async () => {
    const cases = ["please review the code", "can you debug this code for me", "check the code and let me know issues", "please fix my code"];
    for (const prompt of cases) {
      const result = await checkClarity(prompt);
      expect(result.ambiguous, `expected "${prompt}" to be blocked`).toBe(true);
      expect(result.reason).toContain("code content");
    }
  });

  it("does NOT block when actual code is present in the prompt", async () => {
    const result = await checkClarity("review the code below:\n```js\nfunction add(a,b){return a+b}\n```");
    expect(result.ambiguous).toBe(false);
  });

  it("does NOT block when code is provided via referenceContent", async () => {
    const result = await checkClarity("review this code for bugs", "function add(a, b) { return a + b; }");
    expect(result.ambiguous).toBe(false);
  });

  it("regression test: does NOT false-positive on non-programming uses of 'code' — the exact risk found while designing this check", async () => {
    const cases = [
      "review the code of conduct document for our company",
      "please review the QR code, is it valid?",
      "check the bar code on this product",
      "explain the dress code for the event",
    ];
    for (const prompt of cases) {
      const result = await checkClarity(prompt);
      expect(result.ambiguous, `expected "${prompt}" NOT to be blocked`).toBe(false);
    }
  });
});

describe("Email rewrite requested but no email content present", () => {
  it("blocks when an email edit is requested with no email content", async () => {
    const cases = [
      "rewrite this email to sound more professional and concise",
      "can you improve my email",
      "polish this email for me please",
      "proofread my email before I send it",
    ];
    for (const prompt of cases) {
      const result = await checkClarity(prompt);
      expect(result.ambiguous, `expected "${prompt}" to be blocked`).toBe(true);
      expect(result.reason).toContain("email content");
    }
  });

  it("does NOT block when email content is pasted inline after a colon", async () => {
    const result = await checkClarity(
      "rewrite this email: Hi John, just following up on our call yesterday about the contract renewal, let me know your thoughts whenever you get a chance. Thanks, Jane"
    );
    expect(result.ambiguous).toBe(false);
  });

  it("does NOT block when email content is provided via referenceContent", async () => {
    const result = await checkClarity("rewrite this email to sound more professional", "Hi John, just following up on our call yesterday.");
    expect(result.ambiguous).toBe(false);
  });

  it("regression test: a wordy but still content-less request still gets caught, not silently auto-passed by the >=15-words rule", async () => {
    // This specifically tests the ordering fix — these new checks run
    // BEFORE the existing ">=15 words, no '?' -> auto-pass" rule, so a
    // long-but-empty request doesn't slip through untouched.
    const result = await checkClarity(
      "Can you please review the code and give me detailed feedback on style, structure, and any security issues you find"
    );
    expect(result.ambiguous).toBe(true);
  });
});
