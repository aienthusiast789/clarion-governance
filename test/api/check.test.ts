import { describe, it, expect } from "vitest";
import { POST } from "@/app/api/check/route";
import { postRequest } from "../helpers";

describe("POST /api/check (Pattern B, step 1)", () => {
  it("returns 400 when prompt is missing", async () => {
    const res = await POST(postRequest("/api/check", { agentId: "a1" }));
    expect(res.status).toBe(400);
  });

  it("holds execution and returns clarification_needed for an ambiguous prompt — no router decision, no requestToken", async () => {
    const res = await POST(postRequest("/api/check", { agentId: "a1", prompt: "fix it" }));
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.status).toBe("clarification_needed");
    expect(data.clarity.ambiguous).toBe(true);
    expect(data.router).toBeUndefined();
    expect(data.requestToken).toBeUndefined();
  });

  it("returns proceed with a router decision and a requestToken for a clear prompt", async () => {
    const res = await POST(
      postRequest("/api/check", {
        agentId: "a1",
        // Not "rewrite this email..." — replaced after the missing-content
        // clarity checks were added, since that phrasing (with no email
        // content attached) is exactly what those checks now correctly flag.
        prompt: "Write a three-sentence product description for a stainless steel water bottle that keeps drinks cold for 24 hours",
      })
    );
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.status).toBe("proceed");
    expect(data.router.tier).toBeDefined();
    expect(data.router.effort).toBeDefined();
    expect(typeof data.requestToken).toBe("string");
    expect(data.requestToken.length).toBeGreaterThan(0);
  });

  it("does NOT make a model call — proceed response has no token/cost fields", async () => {
    const res = await POST(
      postRequest("/api/check", { agentId: "a1", prompt: "Summarize this long document into three key takeaways" })
    );
    const data = await res.json();
    expect(data.status).toBe("proceed");
    expect(data.inputTokens).toBeUndefined();
    expect(data.costUsd).toBeUndefined();
  });

  it("flags sensitive data present in the prompt itself", async () => {
    const res = await POST(
      postRequest("/api/check", {
        agentId: "a1",
        prompt: "Summarize this ticket from customer john.doe@example.com about a billing issue",
      })
    );
    const data = await res.json();
    expect(data.promptFlags.some((f: { category: string }) => f.category === "email")).toBe(true);
  });

  it("skipClarity bypasses the clarity check even for a normally-ambiguous prompt", async () => {
    const res = await POST(postRequest("/api/check", { agentId: "a1", prompt: "fix it", skipClarity: true }));
    const data = await res.json();
    expect(data.status).toBe("proceed");
  });
});
