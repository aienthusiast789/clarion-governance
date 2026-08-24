import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { GET as listKeysGET, POST as createKeyPOST } from "@/app/api/keys/route";
import { DELETE as revokeKeyDELETE } from "@/app/api/keys/[id]/route";
import { getRequest, postRequest, deleteRequest } from "../helpers";

describe("API key management routes", () => {
  it("creates a key and returns the raw value exactly once", async () => {
    const res = await createKeyPOST(postRequest("/api/keys", { clientId: "acme-corp", label: "Prod key" }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.rawKey).toMatch(/^key_/);
    expect(data.record.clientId).toBe("acme-corp");
    expect(data.record.label).toBe("Prod key");
    // The response must never contain the hash alongside a way to derive the raw key from it
    expect(data.record.keyHash).toBeUndefined();
  });

  it("rejects key creation without a clientId", async () => {
    const res = await createKeyPOST(postRequest("/api/keys", { label: "no client" }));
    expect(res.status).toBe(400);
  });

  it("lists created keys, masked", async () => {
    await createKeyPOST(postRequest("/api/keys", { clientId: "acme-corp", label: "key1" }));
    await createKeyPOST(postRequest("/api/keys", { clientId: "globex-inc", label: "key2" }));

    const res = await listKeysGET(getRequest("/api/keys"));
    const data = await res.json();
    expect(data.keys).toHaveLength(2);
    for (const k of data.keys) {
      expect(k.keyPrefix).toMatch(/^key_/);
      expect(k.keyPrefix.length).toBeLessThan(20); // prefix only, not the full key
    }
  });

  it("revokes a key via DELETE", async () => {
    const createRes = await createKeyPOST(postRequest("/api/keys", { clientId: "acme-corp", label: "to revoke" }));
    const { record } = await createRes.json();

    const delRes = await revokeKeyDELETE(deleteRequest(`/api/keys/${record.id}`), {
      params: Promise.resolve({ id: record.id }),
    });
    expect(delRes.status).toBe(200);

    const listRes = await listKeysGET(getRequest("/api/keys"));
    const listData = await listRes.json();
    const found = listData.keys.find((k: { id: string }) => k.id === record.id);
    expect(found.revoked).toBe(true);
  });

  it("returns 404 when revoking a nonexistent key", async () => {
    const res = await revokeKeyDELETE(deleteRequest("/api/keys/not-real"), {
      params: Promise.resolve({ id: "not-real" }),
    });
    expect(res.status).toBe(404);
  });

  describe("admin gate (when ADMIN_KEY is set)", () => {
    beforeEach(() => {
      process.env.ADMIN_KEY = "super-secret-admin-key";
    });
    afterEach(() => {
      delete process.env.ADMIN_KEY;
    });

    it("rejects key creation without the admin header", async () => {
      const res = await createKeyPOST(postRequest("/api/keys", { clientId: "acme-corp" }));
      expect(res.status).toBe(401);
    });

    it("rejects key listing with the wrong admin header", async () => {
      const res = await listKeysGET(getRequest("/api/keys", { "x-admin-key": "wrong" }));
      expect(res.status).toBe(401);
    });

    it("accepts requests with the correct admin header", async () => {
      const res = await createKeyPOST(
        postRequest("/api/keys", { clientId: "acme-corp" }, { "x-admin-key": "super-secret-admin-key" })
      );
      expect(res.status).toBe(200);
    });
  });
});
