import { describe, it, expect } from "vitest";
import { generateApiKey, listApiKeys, revokeApiKey, findClientByRawKey, hasAnyKeyRecordsEver } from "@/lib/apiKeys";

describe("apiKeys store", () => {
  it("reports no keys initially", async () => {
    expect(await hasAnyKeyRecordsEver()).toBe(false);
  });

  it("generates a key with a raw value that is never stored in plaintext", async () => {
    const { rawKey, record } = await generateApiKey("acme-corp", "Test key");
    expect(rawKey).toMatch(/^key_[a-f0-9]{48}$/);
    expect(record.clientId).toBe("acme-corp");
    expect(JSON.stringify(record)).not.toContain(rawKey);
  });

  it("a freshly generated key authenticates successfully", async () => {
    const { rawKey } = await generateApiKey("acme-corp", "Test key");
    const clientId = await findClientByRawKey(rawKey);
    expect(clientId).toBe("acme-corp");
  });

  it("a wrong key does not authenticate", async () => {
    await generateApiKey("acme-corp", "Test key");
    const clientId = await findClientByRawKey("key_totally_made_up_value");
    expect(clientId).toBeNull();
  });

  it("records lastUsedAt after a successful lookup", async () => {
    const { rawKey, record } = await generateApiKey("acme-corp", "Test key");
    expect(record.lastUsedAt).toBeNull();
    await findClientByRawKey(rawKey);
    // lastUsedAt is updated fire-and-forget (see apiKeys.ts), so give it a tick to land.
    await new Promise((r) => setTimeout(r, 50));
    const keys = await listApiKeys();
    const found = keys.find((k) => k.id === record.id);
    expect(found?.lastUsedAt).not.toBeNull();
  });

  it("a revoked key stops authenticating immediately", async () => {
    const { rawKey, record } = await generateApiKey("acme-corp", "Test key");
    expect(await findClientByRawKey(rawKey)).toBe("acme-corp");

    const revoked = await revokeApiKey(record.id);
    expect(revoked).toBe(true);
    expect(await findClientByRawKey(rawKey)).toBeNull();
  });

  it("revoking an already-revoked key returns false, not an error", async () => {
    const { record } = await generateApiKey("acme-corp", "Test key");
    expect(await revokeApiKey(record.id)).toBe(true);
    expect(await revokeApiKey(record.id)).toBe(false);
  });

  it("revoking a nonexistent key id returns false", async () => {
    expect(await revokeApiKey("00000000-0000-0000-0000-000000000000")).toBe(false);
  });

  it("lists keys newest first", async () => {
    await generateApiKey("client-a", "first");
    await generateApiKey("client-b", "second");
    const keys = await listApiKeys();
    expect(keys[0].clientId).toBe("client-b");
    expect(keys[1].clientId).toBe("client-a");
  });

  it("hasAnyKeyRecordsEver stays true even after the only key is revoked", async () => {
    const { record } = await generateApiKey("acme-corp", "Test key");
    expect(await hasAnyKeyRecordsEver()).toBe(true);
    await revokeApiKey(record.id);
    expect(await hasAnyKeyRecordsEver()).toBe(true);
  });
});
