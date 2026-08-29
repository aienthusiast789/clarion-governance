import { describe, it, expect } from "vitest";
import { POST as processPOST } from "@/app/api/process/route";
import { POST as decidePOST } from "@/app/api/approvals/[approvalId]/decide/route";
import { POST as policiesPOST } from "@/app/api/policies/route";
import { postRequest } from "../helpers";
import { getTraceTimeline } from "@/lib/traceExplorer";

describe("Phase 5: the blocked-to-executed approval chain actually correlates by trace_id", () => {
  it("the resumed execution's timeline links back to the original blocked attempt via parentTraceId", async () => {
    await policiesPOST(
      postRequest("/api/policies", {
        policyId: "chain-correlation-test",
        name: "Chain correlation test",
        rules: [{ conditions: [{ field: "requestedCost", op: "gt", value: 0.00001 }], decision: "APPROVAL", reason: "test" }],
      })
    );

    const initial = await processPOST(
      postRequest("/api/process", {
        prompt: "Write a three-sentence product description for a leather briefcase",
        agentId: "chain-test-agent",
        source: "custom_agent",
      })
    );
    const initialData = await initial.json();
    expect(initialData.status).toBe("approval_required");

    const decideRes = await decidePOST(
      postRequest(`/api/approvals/${initialData.approvalId}/decide`, { decision: "approved", decidedBy: "chain-test-admin" }),
      { params: Promise.resolve({ approvalId: initialData.approvalId }) }
    );
    const decideData = await decideRes.json();
    expect(decideData.executionResult.status).toBe("completed");

    const executedTraceId = decideData.executionResult.event.id;
    // The executed event's own trace differs from the original blocked
    // attempt's trace (a fresh id is minted each time /api/process runs)
    // — but its TIMELINE should still show the parentTraceId link back,
    // which is the exact fix this session made and then had to repair
    // after it broke the resume flow's hash validation.
    const timeline = await getTraceTimeline(executedTraceId, true);
    expect(timeline.length).toBeGreaterThan(0);
    expect(timeline[0].parentTraceId).toBeTruthy();
    expect(timeline[0].parentTraceId).not.toBe(executedTraceId);
  });
});
