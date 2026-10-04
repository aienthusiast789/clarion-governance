import { describe, it, expect, afterEach, vi } from "vitest";
import { GET as eventsGET } from "@/app/api/events/route";
import { POST as createKeyPOST } from "@/app/api/keys/route";
import { isAdminAuthorized } from "@/lib/adminAuth";
import { addEvent } from "@/lib/db";
import { getRequest, postRequest } from "../helpers";
import type { PipelineEvent } from "@/lib/types";

afterEach(() => {
  vi.unstubAllEnvs();
});

async function seedEvent(clientId: string, prompt: string) {
  // Minimal event row for two different clients, so scoping can be checked.
  const event = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    clientId,
    agentId: "agent-1",
    source: "custom_agent",
    originalPrompt: prompt,
    optimizedPrompt: prompt,
    clarity: { needsClarification: false, reason: "", question: null },
    router: { tier: "haiku", reason: "test", model: "claude-haiku-4-5", complexityScore: 1 },
    response: "ok",
    inputTokens: 1,
    outputTokens: 1,
    costUsd: 0.001,
    flags: [],
    actionFlags: [],
    mocked: true,
    latencyMs: 1,
  } as unknown as PipelineEvent;
  await addEvent(event);
}

describe("/api/events access control", () => {
  it("rejects requests with no credentials when ADMIN_KEY is set", async () => {
    vi.stubEnv("ADMIN_KEY", "secret-admin");
    const res = await eventsGET(getRequest("/api/events"));
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.events).toBeUndefined();
  });

  it("rejects a wrong admin key", async () => {
    vi.stubEnv("ADMIN_KEY", "secret-admin");
    const res = await eventsGET(getRequest("/api/events", { "x-admin-key": "nope" }));
    expect(res.status).toBe(401);
  });

  it("returns all clients' events for the correct admin key", async () => {
    vi.stubEnv("ADMIN_KEY", "secret-admin");
    await seedEvent("acme-corp", "acme prompt");
    await seedEvent("globex-inc", "globex prompt");
    const res = await eventsGET(getRequest("/api/events", { "x-admin-key": "secret-admin" }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.events).toHaveLength(2);
  });

  it("scopes a client key to that client only", async () => {
    vi.stubEnv("ADMIN_KEY", "secret-admin");
    const keyRes = await createKeyPOST(
      postRequest("/api/keys", { clientId: "acme-corp", label: "t" }, { "x-admin-key": "secret-admin" })
    );
    const { rawKey } = await keyRes.json();
    await seedEvent("acme-corp", "acme prompt");
    await seedEvent("globex-inc", "globex prompt");

    const res = await eventsGET(getRequest("/api/events", { "x-api-key": rawKey }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.events).toHaveLength(1);
    expect(data.events[0].clientId).toBe("acme-corp");
  });

  it("does NOT fall through to all clients' data on an invalid API key", async () => {
    vi.stubEnv("ADMIN_KEY", "secret-admin");
    // Create one real key so authenticate() is enforcing keys.
    await createKeyPOST(
      postRequest("/api/keys", { clientId: "acme-corp", label: "t" }, { "x-admin-key": "secret-admin" })
    );
    await seedEvent("globex-inc", "globex prompt");

    const res = await eventsGET(getRequest("/api/events", { "x-api-key": "key_not_real" }));
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.events).toBeUndefined();
  });
});

describe("isAdminAuthorized fail-closed behavior", () => {
  it("falls open when ADMIN_KEY is unset outside production (local dev)", () => {
    vi.stubEnv("ADMIN_KEY", "");
    vi.stubEnv("NODE_ENV", "development");
    expect(isAdminAuthorized(getRequest("/api/anything"))).toBe(true);
  });

  it("fails CLOSED when ADMIN_KEY is unset in production", () => {
    vi.stubEnv("ADMIN_KEY", "");
    vi.stubEnv("NODE_ENV", "production");
    expect(isAdminAuthorized(getRequest("/api/anything"))).toBe(false);
  });

  it("accepts only the exact key, including keys of different length", () => {
    vi.stubEnv("ADMIN_KEY", "secret-admin");
    vi.stubEnv("NODE_ENV", "production");
    expect(isAdminAuthorized(getRequest("/x", { "x-admin-key": "secret-admin" }))).toBe(true);
    expect(isAdminAuthorized(getRequest("/x", { "x-admin-key": "secret-admin-extra" }))).toBe(false);
    expect(isAdminAuthorized(getRequest("/x", { "x-admin-key": "s" }))).toBe(false);
    expect(isAdminAuthorized(getRequest("/x"))).toBe(false);
  });
});
