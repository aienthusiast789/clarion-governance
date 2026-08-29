import { describe, it, expect } from "vitest";
import { evaluateToolCall } from "@/lib/toolGovernor";
import { registerTool } from "@/lib/tools";
import { updateAgent, resolveOrRegisterAgent } from "@/lib/agents";

describe("Tool-call governance — baseline rules (real DB-backed module, same 9 cases proven in the prototype)", () => {
  it("an unregistered tool is blocked", async () => {
    const result = await evaluateToolCall({ agentId: "a1", toolId: "nonexistent-tool", actionClass: "READ", arguments: {} }, "client-a");
    expect(result.decision).toBe("BLOCK");
    expect(result.baselinePassed).toBe(false);
    expect(result.reason).toContain("Unknown tool");
  });

  it("a registered READ-only tool permits READ", async () => {
    await registerTool({ toolId: "search-tool", name: "Search", allowedActions: ["READ"] });
    const result = await evaluateToolCall({ agentId: "a2", toolId: "search-tool", actionClass: "READ", arguments: {} }, "client-a");
    expect(result.decision).toBe("ALLOW");
    expect(result.baselinePassed).toBe(true);
  });

  it("a READ-only tool asked to WRITE is blocked — unauthorized action", async () => {
    await registerTool({ toolId: "search-tool-2", name: "Search", allowedActions: ["READ"] });
    const result = await evaluateToolCall({ agentId: "a3", toolId: "search-tool-2", actionClass: "WRITE", arguments: {} }, "client-a");
    expect(result.decision).toBe("BLOCK");
    expect(result.reason).toContain("does not permit WRITE");
  });

  it("a READ-only tool asked to DELETE is blocked — spec's own 'destructive by default' rule", async () => {
    await registerTool({ toolId: "search-tool-3", name: "Search", allowedActions: ["READ"] });
    const result = await evaluateToolCall({ agentId: "a4", toolId: "search-tool-3", actionClass: "DELETE", arguments: {} }, "client-a");
    expect(result.decision).toBe("BLOCK");
  });

  it("a tool that EXPLICITLY permits DELETE passes baseline (policy engine still gets final say)", async () => {
    await registerTool({ toolId: "file-delete-tool", name: "File delete", allowedActions: ["READ", "WRITE", "DELETE"] });
    const result = await evaluateToolCall({ agentId: "a5", toolId: "file-delete-tool", actionClass: "DELETE", arguments: {} }, "client-a");
    expect(result.decision).toBe("ALLOW"); // no policy configured -> allow, matching Phase 2's zero-config default
    expect(result.baselinePassed).toBe(true);
  });

  it("a new tool defaults to READ-only if allowedActions is omitted", async () => {
    await registerTool({ toolId: "default-tool", name: "Default" });
    const result = await evaluateToolCall({ agentId: "a6", toolId: "default-tool", actionClass: "WRITE", arguments: {} }, "client-a");
    expect(result.decision).toBe("BLOCK");
  });

  it("an agent's tool allowlist (Phase 1, unenforced until now) actually restricts which tools it can use", async () => {
    await registerTool({ toolId: "restricted-tool", name: "Restricted", allowedActions: ["READ"] });
    await registerTool({ toolId: "other-tool", name: "Other", allowedActions: ["READ"] });
    await resolveOrRegisterAgent("client-b", "restricted-agent");
    await updateAgent("client-b", "restricted-agent", { toolAllowlist: ["restricted-tool"] });

    const allowedCall = await evaluateToolCall({ agentId: "restricted-agent", toolId: "restricted-tool", actionClass: "READ", arguments: {} }, "client-b");
    expect(allowedCall.decision).toBe("ALLOW");

    const deniedCall = await evaluateToolCall({ agentId: "restricted-agent", toolId: "other-tool", actionClass: "READ", arguments: {} }, "client-b");
    expect(deniedCall.decision).toBe("BLOCK");
    expect(deniedCall.reason).toContain("not authorized to use tool");
  });

  it("an agent with no allowlist configured (null) can use any registered tool it's otherwise permitted for — zero-config preserved", async () => {
    await registerTool({ toolId: "open-tool", name: "Open", allowedActions: ["READ"] });
    const result = await evaluateToolCall({ agentId: "unrestricted-agent", toolId: "open-tool", actionClass: "READ", arguments: {} }, "client-c");
    expect(result.decision).toBe("ALLOW");
  });

  it("SEND_EXTERNAL with no destination is blocked", async () => {
    await registerTool({ toolId: "email-tool", name: "Email", allowedActions: ["SEND_EXTERNAL"] });
    const result = await evaluateToolCall({ agentId: "a7", toolId: "email-tool", actionClass: "SEND_EXTERNAL", arguments: {} }, "client-a");
    expect(result.decision).toBe("BLOCK");
    expect(result.reason).toContain("requires a destination");
  });

  it("SEND_EXTERNAL with a destination passes baseline", async () => {
    await registerTool({ toolId: "email-tool-2", name: "Email", allowedActions: ["SEND_EXTERNAL"] });
    const result = await evaluateToolCall(
      { agentId: "a8", toolId: "email-tool-2", actionClass: "SEND_EXTERNAL", arguments: {}, destination: "customer@example.com" },
      "client-a"
    );
    expect(result.decision).toBe("ALLOW");
  });
});

describe("Tool-call governance — argument inspection ('model-generated arguments are never trusted automatically')", () => {
  it("arguments containing sensitive data are flagged, even though the call itself may still be allowed", async () => {
    await registerTool({ toolId: "crm-tool", name: "CRM", allowedActions: ["WRITE"] });
    const result = await evaluateToolCall(
      { agentId: "a9", toolId: "crm-tool", actionClass: "WRITE", arguments: { note: "Customer SSN is 123-45-6789" } },
      "client-a"
    );
    expect(result.findings.dlpFlagCount).toBeGreaterThan(0);
  });

  it("arguments containing a destructive command pattern are flagged", async () => {
    await registerTool({ toolId: "shell-tool", name: "Shell", allowedActions: ["WRITE"] });
    const result = await evaluateToolCall(
      { agentId: "a10", toolId: "shell-tool", actionClass: "WRITE", arguments: { command: "rm -rf /data" } },
      "client-a"
    );
    expect(result.findings.actionFlagCount).toBeGreaterThan(0);
  });
});

describe("Tool-call governance — the Policy Engine layer still applies after baseline passes", () => {
  it("a policy can still BLOCK a tool call that passed every baseline check", async () => {
    const { createPolicyVersion } = await import("@/lib/policies");
    await registerTool({ toolId: "policy-gated-tool", name: "Policy gated", allowedActions: ["WRITE"] });
    await createPolicyVersion({
      policyId: "block-write-policy",
      name: "Block all writes",
      rules: [{ conditions: [{ field: "actionType", op: "eq", value: "tool_call" }], decision: "BLOCK", reason: "writes disabled" }],
    });
    const result = await evaluateToolCall({ agentId: "a11", toolId: "policy-gated-tool", actionClass: "WRITE", arguments: {} }, "client-a");
    expect(result.decision).toBe("BLOCK");
    expect(result.baselinePassed).toBe(true); // baseline passed — the POLICY is what blocked it
    expect(result.policyResult?.decision).toBe("BLOCK");
  });

  it("a policy can target toolActionClass specifically, not just the generic actionType", async () => {
    const { createPolicyVersion } = await import("@/lib/policies");
    await registerTool({ toolId: "delete-gated-tool", name: "Delete gated", allowedActions: ["READ", "DELETE"] });
    await createPolicyVersion({
      policyId: "approve-deletes-policy",
      name: "Deletes require approval",
      rules: [{ conditions: [{ field: "toolActionClass", op: "eq", value: "DELETE" }], decision: "APPROVAL", reason: "delete requires approval" }],
    });
    const deleteResult = await evaluateToolCall({ agentId: "a12", toolId: "delete-gated-tool", actionClass: "DELETE", arguments: {} }, "client-a");
    expect(deleteResult.decision).toBe("APPROVAL");

    const readResult = await evaluateToolCall({ agentId: "a13", toolId: "delete-gated-tool", actionClass: "READ", arguments: {} }, "client-a");
    expect(readResult.decision).toBe("ALLOW"); // the policy only targets DELETE, READ is unaffected
  });
});
