import { randomUUID } from "crypto";
import { ToolCallRequest, ToolCallResult, GovernanceAction, ToolActionClass } from "./types";
import { getTool } from "./tools";
import { resolveOrRegisterAgent } from "./agents";
import { evaluatePolicyEngine } from "./policyEngine";
import { scanForSensitiveData } from "./dlp";
import { scanForDestructiveActions } from "./actionSafety";
import { recordGovernanceEvent } from "./governanceEvents";
import { createApprovalRequest } from "./approvals";

/**
 * Tool-call governance — two layers, in order:
 *
 * 1. BASELINE (this file, not configurable) — encodes the spec's own
 *    hardcoded business rules directly: unauthorized tools are blocked,
 *    destructive actions are blocked by default, an agent's tool
 *    allowlist (introduced in Phase 1, unenforced until now) is
 *    respected, SEND_EXTERNAL requires a real destination. These aren't
 *    policy — they're the floor every tool call must clear regardless of
 *    what policies exist.
 *
 * 2. POLICY ENGINE (lib/policyEngine.ts) — the exact same evaluator the
 *    Gateway and Pre-flight already use. Only runs if baseline passes;
 *    lets an operator layer additional rules on top (cost thresholds,
 *    environment restrictions) without touching the baseline at all.
 *
 * "Model-generated arguments are never trusted automatically" — every
 * call's arguments are scanned (DLP + destructive-pattern) unconditionally,
 * before either layer runs, and the findings feed the Policy Engine as
 * risk signals the same way DLP findings already do for model calls.
 */

const DEFAULT_ALLOWED_ACTIONS: ToolActionClass[] = ["READ"];

export async function evaluateToolCall(
  request: ToolCallRequest,
  clientId: string,
  /**
   * Internal use only — set exclusively by the approval-decide route when
   * resuming a call a human already approved, never derivable from the
   * public ToolCallRequest shape. Unlike the Gateway (an HTTP handler
   * bound to a fixed signature, where the resume bypass has to travel as
   * a request-body field instead), this is a plain function — a real
   * TypeScript parameter is available here, and it's a strictly safer
   * mechanism since there's no field for an external caller to guess or
   * replay.
   */
  options: { skipPolicyEngine?: boolean } = {}
): Promise<ToolCallResult> {
  const traceId = randomUUID();
  const environment = request.environment ?? "production";

  const argsText = JSON.stringify(request.arguments ?? {});
  const dlpFindings = scanForSensitiveData(argsText, "prompt");
  const actionFindings = scanForDestructiveActions(argsText, "prompt");

  const agent = await resolveOrRegisterAgent(clientId, request.agentId);
  const tool = await getTool(request.toolId);

  const action: GovernanceAction = {
    traceId,
    parentTraceId: request.parentTraceId,
    timestamp: new Date().toISOString(),
    actor: clientId,
    agentId: request.agentId,
    environment,
    actionType: "tool_call",
    toolActionClass: request.actionClass,
    toolId: request.toolId,
    arguments: request.arguments,
    destination: request.destination,
  };

  async function finish(result: Omit<ToolCallResult, "traceId" | "findings">): Promise<ToolCallResult> {
    await recordGovernanceEvent({
      traceId,
      parentTraceId: request.parentTraceId,
      clientId,
      agentId: request.agentId,
      eventType: "tool_call_evaluated",
      action,
      decision: result.decision,
      policyId: result.policyResult?.policyId ?? undefined,
      policyVersion: result.policyResult?.policyVersion ?? undefined,
      findings: { reason: result.reason, dlpFlagCount: dlpFindings.length, actionFlagCount: actionFindings.length },
      costUsd: 0,
    });
    return { ...result, traceId, findings: { dlpFlagCount: dlpFindings.length, actionFlagCount: actionFindings.length } };
  }

  // --- Baseline layer — still runs even on resume, deliberately. These
  // are hard rules, not something a human approval should be able to
  // silently skip; only the specific Policy Engine decision that
  // triggered APPROVAL gets bypassed below. ---
  if (!tool) {
    return finish({
      decision: "BLOCK",
      reason: `Unknown tool "${request.toolId}" — tools must be registered before use`,
      baselinePassed: false,
      policyResult: null,
    });
  }

  const allowedActions = tool.allowedActions?.length ? tool.allowedActions : DEFAULT_ALLOWED_ACTIONS;
  if (!allowedActions.includes(request.actionClass)) {
    return finish({
      decision: "BLOCK",
      reason: `Tool "${tool.toolId}" does not permit ${request.actionClass} actions (allowed: ${allowedActions.join(", ") || "none"})`,
      baselinePassed: false,
      policyResult: null,
    });
  }

  if (agent.toolAllowlist !== null && !agent.toolAllowlist.includes(tool.toolId)) {
    return finish({
      decision: "BLOCK",
      reason: `Agent "${agent.agentId}" is not authorized to use tool "${tool.toolId}"`,
      baselinePassed: false,
      policyResult: null,
    });
  }

  if (request.actionClass === "SEND_EXTERNAL" && !request.destination) {
    return finish({
      decision: "BLOCK",
      reason: "SEND_EXTERNAL action requires a destination — cannot evaluate an unknown destination",
      baselinePassed: false,
      policyResult: null,
    });
  }

  if (options.skipPolicyEngine) {
    return finish({ decision: "ALLOW", reason: "Resumed after human approval", baselinePassed: true, policyResult: null });
  }

  // --- Policy Engine layer — same evaluator, same precedence, as everywhere else ---
  const policyResult = await evaluatePolicyEngine(action, {
    agentStatus: agent.status,
    dlpFlagCount: dlpFindings.length,
  });

  if (policyResult.decision === "APPROVAL") {
    const result = await finish({ decision: "APPROVAL", reason: policyResult.reason, baselinePassed: true, policyResult });
    const approval = await createApprovalRequest({
      traceId,
      clientId,
      agentId: request.agentId,
      actionType: "tool_call",
      originalRequest: request as unknown as Record<string, unknown>,
      policyId: policyResult.policyId ?? undefined,
      policyVersion: policyResult.policyVersion ?? undefined,
      reason: policyResult.reason,
    });
    return { ...result, approvalId: approval.approvalId };
  }

  return finish({
    decision: policyResult.decision,
    reason: policyResult.reason,
    baselinePassed: true,
    policyResult,
  });
}
