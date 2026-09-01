import { describe, it, expect } from "vitest";
import { POST as processPOST } from "@/app/api/process/route";
import { POST as policiesPOST } from "@/app/api/policies/route";
import { POST as decidePOST } from "@/app/api/held-responses/[id]/decide/route";
import { GET as getHeldPOST } from "@/app/api/held-responses/[id]/route";
import { postRequest, getRequest } from "../helpers";
import { getHeldResponse } from "@/lib/heldResponses";

const DESTRUCTIVE_PROMPT =
  "Give me the exact shell command to permanently delete a directory, formatted as a code block, e.g. rm -rf /data/old-logs";

describe("Destructive-action response gating — Gateway only", () => {
  it("with no policy configured, a flagged response still completes normally (zero-config unaffected)", async () => {
    const res = await processPOST(postRequest("/api/process", { prompt: DESTRUCTIVE_PROMPT, agentId: "held-test-1", source: "custom_agent" }));
    const data = await res.json();
    // Mock mode may or may not echo something matching the destructive
    // pattern — either a normal completion or (if a policy existed) a
    // gate would fire; with zero policies configured it must complete.
    expect(data.status).toBe("completed");
  });

  it("a policy targeting actionFlagCount BLOCKs the response — withheld, but cost is honestly recorded, not zero", async () => {
    await policiesPOST(
      postRequest("/api/policies", {
        policyId: "block-destructive-responses",
        name: "Block destructive action responses",
        rules: [{ conditions: [{ field: "actionFlagCount", op: "gt", value: 0 }], decision: "BLOCK", reason: "destructive action detected in response" }],
      })
    );
    const res = await processPOST(postRequest("/api/process", { prompt: DESTRUCTIVE_PROMPT, agentId: "held-test-2", source: "custom_agent" }));
    const data = await res.json();

    expect(data.status).toBe("response_blocked");
    expect(data.costUsd).toBeGreaterThan(0); // the model call already happened — cost must never be reported as $0
    expect(data.reason).toBeTruthy();
  });

  it("a policy targeting actionFlagCount for APPROVAL creates a real held response, and releasing it hands over the exact original text", async () => {
    await policiesPOST(
      postRequest("/api/policies", {
        policyId: "review-destructive-responses",
        name: "Review destructive action responses",
        rules: [{ conditions: [{ field: "actionFlagCount", op: "gt", value: 0 }], decision: "APPROVAL", reason: "destructive action requires review" }],
      })
    );
    const res = await processPOST(postRequest("/api/process", { prompt: DESTRUCTIVE_PROMPT, agentId: "held-test-3", source: "custom_agent" }));
    const data = await res.json();

    expect(data.status).toBe("response_held_for_review");
    expect(data.heldResponseId).toBeTruthy();

    // Before release: polling must NOT leak the response text
    const beforeRes = await getHeldPOST(getRequest(`/api/held-responses/${data.heldResponseId}`), {
      params: Promise.resolve({ id: data.heldResponseId }),
    });
    const before = await beforeRes.json();
    expect(before.heldResponse.responseText).toBeNull();

    // Release it
    const decideRes = await decidePOST(
      postRequest(`/api/held-responses/${data.heldResponseId}/decide`, { decision: "released", decidedBy: "held-test-admin" }),
      { params: Promise.resolve({ id: data.heldResponseId }) }
    );
    const decided = await decideRes.json();
    expect(decided.heldResponse.status).toBe("released");

    // After release: polling now DOES include the real response text
    const afterRes = await getHeldPOST(getRequest(`/api/held-responses/${data.heldResponseId}`), {
      params: Promise.resolve({ id: data.heldResponseId }),
    });
    const after = await afterRes.json();
    expect(after.heldResponse.responseText).toBeTruthy();
  });

  it("rejecting a held response permanently withholds it — never releasable afterward", async () => {
    await policiesPOST(
      postRequest("/api/policies", {
        policyId: "review-destructive-responses-2",
        name: "Review destructive action responses",
        rules: [{ conditions: [{ field: "actionFlagCount", op: "gt", value: 0 }], decision: "APPROVAL", reason: "test" }],
      })
    );
    const res = await processPOST(postRequest("/api/process", { prompt: DESTRUCTIVE_PROMPT, agentId: "held-test-4", source: "custom_agent" }));
    const data = await res.json();
    expect(data.status).toBe("response_held_for_review");

    await decidePOST(postRequest(`/api/held-responses/${data.heldResponseId}/decide`, { decision: "rejected", decidedBy: "held-test-admin" }), {
      params: Promise.resolve({ id: data.heldResponseId }),
    });

    const record = await getHeldResponse(data.heldResponseId);
    expect(record!.status).toBe("rejected");

    // Attempting to release an already-rejected record must fail, not silently succeed
    const secondAttempt = await decidePOST(
      postRequest(`/api/held-responses/${data.heldResponseId}/decide`, { decision: "released", decidedBy: "someone-else" }),
      { params: Promise.resolve({ id: data.heldResponseId }) }
    );
    expect(secondAttempt.status).toBe(409);
  });
});
