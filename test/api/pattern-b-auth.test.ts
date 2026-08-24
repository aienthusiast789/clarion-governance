import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { POST as checkPOST } from "@/app/api/check/route";
import { postRequest } from "../helpers";

describe("Pattern B auth enforcement (when API_KEYS is configured)", () => {
  beforeEach(() => {
    process.env.API_KEYS = "key_abc123:acme-corp";
  });
  afterEach(() => {
    delete process.env.API_KEYS;
  });

  it("rejects a request with no API key", async () => {
    const res = await checkPOST(postRequest("/api/check", { agentId: "a1", prompt: "a clear enough test prompt here" }));
    expect(res.status).toBe(401);
  });

  it("rejects a request with the wrong API key", async () => {
    const res = await checkPOST(
      postRequest("/api/check", { agentId: "a1", prompt: "a clear enough test prompt here" }, { "x-api-key": "wrong" })
    );
    expect(res.status).toBe(401);
  });

  it("accepts a request with the correct API key", async () => {
    const res = await checkPOST(
      postRequest(
        "/api/check",
        { agentId: "a1", prompt: "a clear enough test prompt here" },
        { "x-api-key": "key_abc123" }
      )
    );
    expect(res.status).toBe(200);
  });
});
