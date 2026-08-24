import { describe, it, expect } from "vitest";
import { POST as createKeyPOST } from "@/app/api/keys/route";
import { DELETE as revokeKeyDELETE } from "@/app/api/keys/[id]/route";
import { POST as checkPOST } from "@/app/api/check/route";
import { postRequest, deleteRequest } from "../helpers";

describe("Generated keys actually gate the real pipeline (not just the key-management API)", () => {
  it("a freshly generated key authenticates a real /api/check request", async () => {
    const createRes = await createKeyPOST(postRequest("/api/keys", { clientId: "acme-corp", label: "e2e test" }));
    const { rawKey } = await createRes.json();

    const checkRes = await checkPOST(
      postRequest(
        "/api/check",
        { agentId: "a1", prompt: "Rewrite this email to sound professional and concise" },
        { "x-api-key": rawKey }
      )
    );
    expect(checkRes.status).toBe(200);
    const data = await checkRes.json();
    expect(data.status).toBe("proceed");
  });

  it("a request with no key is rejected once ANY key exists in the system", async () => {
    await createKeyPOST(postRequest("/api/keys", { clientId: "acme-corp", label: "e2e test 2" }));

    const checkRes = await checkPOST(postRequest("/api/check", { agentId: "a1", prompt: "a normal enough prompt" }));
    expect(checkRes.status).toBe(401);
  });

  it("revoking a key immediately blocks it from the real pipeline, mid-session", async () => {
    const createRes = await createKeyPOST(postRequest("/api/keys", { clientId: "acme-corp", label: "e2e test 3" }));
    const { rawKey, record } = await createRes.json();

    // Works before revocation
    const before = await checkPOST(
      postRequest("/api/check", { agentId: "a1", prompt: "a normal enough test prompt here" }, { "x-api-key": rawKey })
    );
    expect(before.status).toBe(200);

    // Revoke
    await revokeKeyDELETE(deleteRequest(`/api/keys/${record.id}`), { params: Promise.resolve({ id: record.id }) });

    // Same key, same pipeline endpoint, now rejected — no restart, no delay
    const after = await checkPOST(
      postRequest("/api/check", { agentId: "a1", prompt: "a normal enough test prompt here" }, { "x-api-key": rawKey })
    );
    expect(after.status).toBe(401);
  });
});
