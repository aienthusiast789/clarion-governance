import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { PipelineRequest, PipelineEvent, EffortLevel } from "@/lib/types";
import { checkClarity } from "@/lib/clarity";
import { optimizePrompt } from "@/lib/optimizer";
import { routeRequest } from "@/lib/router";
import { callClaude, callClaudeWithCaching } from "@/lib/claude";
import { calculateCost, calculateCostWithCache } from "@/lib/pricing";
import { scanForSensitiveData } from "@/lib/dlp";
import { applyPiiGate, PII_BLOCK_REASON } from "@/lib/piiGate";
import { scanForDestructiveActions } from "@/lib/actionSafety";
import { addEvent } from "@/lib/db";
import { gatewaySuspension } from "@/lib/assets";
import { addBlockedSpawn } from "@/lib/blockedSpawns";
import { addClarityBlock } from "@/lib/clarityBlocks";
import { authenticate } from "@/lib/auth";
import { resolveSubagentContext } from "@/lib/subagentGovernor";
import { resolveOrRegisterAgent } from "@/lib/agents";
import { recordGovernanceEvent } from "@/lib/governanceEvents";
import { evaluatePolicyEngine } from "@/lib/policyEngine";
import { GovernanceAction, GovernanceDecision, PolicyDecisionResult } from "@/lib/types";
import { estimateTokens } from "@/lib/pricing";
import { createApprovalRequest, getApproval, hashRequestBody } from "@/lib/approvals";
import { createHeldResponse } from "@/lib/heldResponses";
import { WITHHELD_BLOCKED_REPLY, WITHHELD_HELD_REPLY, WITHHELD_UNCHECKED_REPLY } from "@/lib/withheldReply";

/** Only Sonnet/Opus tiers document effort support; Haiku doesn't, so never send it there. */
function effortForTier(tier: string, effort: EffortLevel): EffortLevel | undefined {
  return tier === "haiku" ? undefined : effort;
}

/**
 * Pattern A — the gateway model. The client sends a raw prompt and this
 * route does everything: subagent-tree governance, clarity, routing
 * (model tier + effort level), the actual model call, cost, DLP, and
 * destructive-action safety scanning.
 *
 * If `referenceContent` is provided, it's sent as a cacheable system block
 * — cached only if it clears Anthropic's 1,024-token minimum
 * (lib/cacheAdvisor.ts checks this for real). The prompt itself is always
 * variable and is never cached.
 *
 * If `parentRequestId` is provided, this request is treated as a subagent
 * spawn: depth, concurrency, and cumulative tree budget are checked against
 * policy BEFORE any model call, mirroring Anthropic's own
 * CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH / MAX_CONCURRENT_SUBAGENTS / max_budget_usd.
 */
export async function POST(req: NextRequest) {
  const start = Date.now();
  const body = (await req.json()) as PipelineRequest;

  if (!body.prompt || !body.prompt.trim()) {
    return NextResponse.json({ error: "prompt is required" }, { status: 400 });
  }

  // Phase 4: a resumed request (constructed by the approval-decide route,
  // never by a normal client — see lib/approvals.ts) carries no x-api-key
  // header, since it's a re-invocation of this handler from inside
  // another route rather than a real incoming HTTP call. Once the
  // approval reference is confirmed genuine below, its clientId is used
  // directly instead of calling authenticate() — the alternative would
  // require reconstructing the original caller's raw API key, which
  // Clarion structurally can't do (only the hash is ever stored). This
  // bypass is safe specifically because it's narrowly gated on an
  // approval record that must already be status='approved' AND whose
  // stored request hash matches this exact body — not derivable by
  // anything an external caller could construct on their own.
  let auth: { ok: boolean; clientId?: string; error?: string; userLabel?: string };
  let resumedApproval: Awaited<ReturnType<typeof getApproval>> = null;
  if (body.approvedApprovalId) {
    resumedApproval = await getApproval(body.approvedApprovalId);
    const bodyHash = hashRequestBody(body as unknown as Record<string, unknown>);
    if (resumedApproval && resumedApproval.status === "approved" && hashRequestBody(resumedApproval.originalRequest) === bodyHash) {
      auth = { ok: true, clientId: resumedApproval.clientId };
    } else {
      return NextResponse.json({ error: "Invalid or already-consumed approval reference" }, { status: 400 });
    }
  } else {
    auth = await authenticate(req);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: 401 });
    }
  }

  const agentId = body.agentId || "unnamed-agent";
  const source = body.source || "custom_agent";
  const project = typeof body.project === "string" && body.project.trim() ? body.project.trim().slice(0, 120) : undefined;
  const person = typeof body.person === "string" && body.person.trim() ? body.person.trim().slice(0, 120) : undefined;

  // Kill switch: a suspended Claude asset (for this project, or tenant-wide) stops gateway traffic before any model call.
  const suspended = await gatewaySuspension(auth.clientId!, project);
  if (suspended) {
    return NextResponse.json(
      { error: `Blocked: "${suspended.name}" is suspended in the AI asset registry.`, decision: "BLOCK", assetId: suspended.id },
      { status: 403 }
    );
  }

  // Phase 1: trace_id and agent identity resolution. Reusing the existing
  // event-id/parentRequestId mechanism as the trace correlator rather than
  // inventing a parallel ID system — a spawned request's parentRequestId
  // already IS its parent's trace_id, since every PipelineEvent has always
  // had a randomUUID() id. Generating it here (once) instead of separately
  // inside each branch below means the same id is used consistently as
  // both the eventual PipelineEvent.id and the governance trace_id.
  const traceId = randomUUID();
  const agent = await resolveOrRegisterAgent(auth.clientId!, agentId);

  function baseGovernanceAction(): GovernanceAction {
    return {
      traceId,
      // Phase 5: a resumed-after-approval request links back to the
      // ORIGINAL blocked attempt's trace via approvalOriginTraceId, so
      // the Trace Explorer can present the full "blocked → approved →
      // executed" story as one correlated chain. Falls back to
      // parentRequestId for the (mutually exclusive) subagent-spawn case.
      parentTraceId: body.approvalOriginTraceId ?? body.parentRequestId,
      timestamp: new Date().toISOString(),
      actor: auth.clientId!,
      agentId,
      environment: agent.environment,
      actionType: "model_call",
    };
  }

  // Stage 0: subagent-tree governance — block BEFORE spending any tokens, same principle as the clarity check.
  const subagentResolution = await resolveSubagentContext(body, auth.clientId!);
  if (!subagentResolution.allowed) {
    // Record the block itself — this is the fix for a real bug: without
    // this line, a blocked spawn was never written anywhere at all (this
    // function returns before ever reaching addEvent() below), so the
    // dashboard's "subagent spawns blocked" stat could never read
    // anything but zero, no matter how many spawns actually got blocked.
    await addBlockedSpawn({ clientId: auth.clientId!, agentId, info: subagentResolution.info, traceId });
    await recordGovernanceEvent({
      traceId,
      parentTraceId: body.approvalOriginTraceId ?? body.parentRequestId,
      clientId: auth.clientId!,
      agentId,
      eventType: "spawn_block",
      action: baseGovernanceAction(),
      decision: "BLOCK",
      findings: { blockReason: subagentResolution.info.blockReason },
      costUsd: 0,
    });
    return NextResponse.json({
      status: "spawn_blocked",
      subagent: subagentResolution.info,
    });
  }

  // Pre-model data gate: must stay ahead of the clarity check (which can call
  // a model) and every step that saves the prompt. Errors here stop the request.
  const gate = applyPiiGate(body.prompt, body.referenceContent);
  if (!gate.allowed) {
    await recordGovernanceEvent({
      traceId,
      parentTraceId: body.approvalOriginTraceId ?? body.parentRequestId,
      clientId: auth.clientId!,
      agentId,
      eventType: "model_call_completed",
      action: baseGovernanceAction(),
      decision: "BLOCK",
      // Categories and counts only - never the detected values.
      findings: { reason: PII_BLOCK_REASON, dataGate: gate.mode, flags: gate.flags },
      costUsd: 0,
    });
    return NextResponse.json({ status: "data_blocked", reason: PII_BLOCK_REASON, flags: gate.flags, traceId });
  }
  // From here on, only the gated text is used (model calls, logs, approvals).
  body.prompt = gate.prompt;
  if (gate.referenceContent !== undefined) body.referenceContent = gate.referenceContent;
  const promptFlags = gate.flags;

  const clarity = body.skipClarity
    ? { ambiguous: false, reason: "Clarification already provided by caller" }
    : await checkClarity(body.prompt, body.referenceContent);

  if (clarity.ambiguous) {
    // Record the block itself — same fix as the blocked-spawn bug: without
    // this, a clarity block was never written anywhere at all (this
    // function returns before ever reaching addEvent() below), so the
    // dashboard's "clarity triggered" stat could never read anything but
    // zero, no matter how many requests actually got blocked.
    await addClarityBlock({
      clientId: auth.clientId!,
      agentId,
      prompt: body.prompt,
      reason: clarity.reason ?? "Ambiguous (no reason recorded)",
      question: clarity.question,
      traceId,
    });
    await recordGovernanceEvent({
      traceId,
      parentTraceId: body.approvalOriginTraceId ?? body.parentRequestId,
      clientId: auth.clientId!,
      agentId,
      eventType: "clarity_block",
      action: baseGovernanceAction(),
      decision: "BLOCK",
      findings: { reason: clarity.reason, question: clarity.question },
      costUsd: 0,
    });
    return NextResponse.json({ status: "clarification_needed", clarity, flags: promptFlags });
  }

  // Phase 4: resume-after-approval bypass. Validated once already, at the
  // top of this function (before auth) — reused here rather than
  // re-checking, since the approval reference can't change mid-request.
  let policyResult: PolicyDecisionResult;
  if (resumedApproval) {
    policyResult = {
      decision: "ALLOW",
      policyId: resumedApproval.policyId,
      policyVersion: resumedApproval.policyVersion,
      matchedRules: [],
      reason: "Resumed after human approval",
      riskFlags: [],
    };
  } else {
    // Phase 2: Policy Engine — evaluated right before the model call, after
    // the existing subagent/clarity gates (left completely untouched above)
    // so their tested behavior doesn't change. Uses a WORST-CASE pre-call
    // cost estimate (real token counts aren't known until after the model
    // responds) — the only honest way to enforce a cost policy BEFORE the
    // side effect it's meant to prevent, rather than after the money's
    // already spent. The real, exact cost is still what gets logged on the
    // completed event afterward; this estimate exists purely so a
    // cost-based policy has something to evaluate against in time to act.
    const preCallTier = routeRequest(body.prompt);
    const estimatedCost = calculateCost(preCallTier.tier, estimateTokens(body.prompt), 1024);
    const policyAction: GovernanceAction = { ...baseGovernanceAction(), modelId: preCallTier.model, requestedCost: estimatedCost };
    policyResult = await evaluatePolicyEngine(policyAction, {
      agentStatus: agent.status,
      dlpFlagCount: promptFlags.length,
      clarityAmbiguous: false,
    });

    if (policyResult.decision === "BLOCK") {
      await recordGovernanceEvent({
        traceId,
        parentTraceId: body.approvalOriginTraceId ?? body.parentRequestId,
        clientId: auth.clientId!,
        agentId,
        eventType: "model_call_completed",
        action: policyAction,
        decision: policyResult.decision,
        policyId: policyResult.policyId ?? undefined,
        policyVersion: policyResult.policyVersion ?? undefined,
        findings: { reason: policyResult.reason, matchedRules: policyResult.matchedRules, riskFlags: policyResult.riskFlags },
        costUsd: 0,
      });
      return NextResponse.json({ status: "policy_blocked", policy: policyResult });
    }

    if (policyResult.decision === "APPROVAL") {
      await recordGovernanceEvent({
        traceId,
        parentTraceId: body.approvalOriginTraceId ?? body.parentRequestId,
        clientId: auth.clientId!,
        agentId,
        eventType: "model_call_completed",
        action: policyAction,
        decision: policyResult.decision,
        policyId: policyResult.policyId ?? undefined,
        policyVersion: policyResult.policyVersion ?? undefined,
        findings: { reason: policyResult.reason, matchedRules: policyResult.matchedRules, riskFlags: policyResult.riskFlags },
        costUsd: 0,
      });
      const approval = await createApprovalRequest({
        traceId,
        clientId: auth.clientId!,
        agentId,
        actionType: "model_call",
        requestedBy: auth.userLabel,
        originalRequest: body as unknown as Record<string, unknown>,
        policyId: policyResult.policyId ?? undefined,
        policyVersion: policyResult.policyVersion ?? undefined,
        reason: policyResult.reason,
      });
      return NextResponse.json({ status: "approval_required", policy: policyResult, approvalId: approval.approvalId });
    }
  }

  let event: PipelineEvent;

  if (body.referenceContent && body.referenceContent.trim()) {
    // --- Cached reference content path ---
    const referenceContent = body.referenceContent.trim();
    const decision = routeRequest(body.prompt);
    const userText = `<input>${body.prompt}</input>`;
    const result = await callClaudeWithCaching(
      decision.model,
      referenceContent,
      userText,
      1024,
      effortForTier(decision.tier, decision.effort)
    );

    const breakdown = result.cacheEligible
      ? calculateCostWithCache(decision.tier, result.freshInputTokens, result.cacheWriteTokens, result.cacheReadTokens, result.outputTokens)
      : { totalCost: calculateCost(decision.tier, result.freshInputTokens, result.outputTokens), savingsUsd: 0 };

    const responseFlags = scanForSensitiveData(result.text, "response");
    const actionFlags = scanForDestructiveActions(result.text, "response");

    event = {
      id: traceId,
      timestamp: new Date().toISOString(),
      clientId: auth.clientId!,
      agentId,
      source,
      aiTool: "claude",
      project,
      person,
      feedMode: "live",
      originalPrompt: body.prompt,
      optimizedPrompt: userText,
      clarity,
      router: decision,
      response: result.text,
      inputTokens: result.freshInputTokens + result.cacheWriteTokens + result.cacheReadTokens,
      outputTokens: result.outputTokens,
      costUsd: breakdown.totalCost,
      flags: [...promptFlags, ...responseFlags],
      actionFlags,
      mocked: result.mocked,
      latencyMs: Date.now() - start,
      referenceContentPreview: referenceContent.length > 200 ? referenceContent.slice(0, 200) + "…" : referenceContent,
      cache: {
        freshInputTokens: result.freshInputTokens,
        cacheWriteTokens: result.cacheWriteTokens,
        cacheReadTokens: result.cacheReadTokens,
        savingsUsd: breakdown.savingsUsd,
        simulated: result.mocked,
        eligible: result.cacheEligible,
        eligibilityReason: result.cacheEligibilityReason,
      },
      subagent: subagentResolution.info,
      ...(result.speed !== undefined ? { speed: result.speed } : {}),
    };
  } else {
    // --- Plain optimizer path ---
    const { optimized } = optimizePrompt(body.prompt);
    const decision = routeRequest(optimized);
    const systemPrompt =
      "You are a helpful AI assistant completing a task on behalf of a user. Respond directly and completely.";
    const result = await callClaude(
      decision.model,
      systemPrompt,
      optimized,
      1024,
      effortForTier(decision.tier, decision.effort)
    );
    const costUsd = calculateCost(decision.tier, result.inputTokens, result.outputTokens);
    const responseFlags = scanForSensitiveData(result.text, "response");
    const actionFlags = scanForDestructiveActions(result.text, "response");

    event = {
      id: traceId,
      timestamp: new Date().toISOString(),
      clientId: auth.clientId!,
      agentId,
      source,
      aiTool: "claude",
      project,
      person,
      feedMode: "live",
      originalPrompt: body.prompt,
      optimizedPrompt: optimized,
      clarity,
      router: decision,
      response: result.text,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      costUsd,
      flags: [...promptFlags, ...responseFlags],
      actionFlags,
      mocked: result.mocked,
      latencyMs: Date.now() - start,
      subagent: subagentResolution.info,
      ...(result.speed !== undefined ? { speed: result.speed } : {}),
    };
  }

  /**
   * Post-generation destructive-action check — Gateway only. This is a
   * SEPARATE policy evaluation from the pre-call one earlier in this
   * function; actionFlagCount doesn't exist until the response has
   * actually been generated, so the pre-call check could never have seen
   * it. Only reachable here: Pre-flight and MCP never see the generated
   * response at all (the client makes its own call in the Pre-flight
   * pattern), so this check structurally cannot exist for those paths.
   *
   * Skipped entirely when nothing was flagged — any policy meaningfully
   * targeting actionFlagCount needs it to be greater than zero to ever
   * match, so there's no real evaluation to skip in the common case, and
   * this avoids an extra policy lookup on every single completed request.
   *
   * "Block" here can only mean withholding the response — the model call
   * already happened, so the cost is already spent either way. That cost
   * is recorded honestly on both outcomes below, never as $0.
   *
   * The check runs BEFORE the event is saved. A blocked or held reply must
   * never reach the events table, which feeds the trace view and dashboard.
   * A held reply lives only in held_responses until a reviewer decides.
   */
  const completed = event;

  // One governance record per model call, carrying the final decision.
  const saveOutcome = async (
    outcome: GovernanceDecision,
    storedReply: string,
    policy?: { policyId?: string | null; policyVersion?: number | null; reason?: string }
  ) => {
    await addEvent({ ...completed, response: storedReply });
    await recordGovernanceEvent({
      traceId,
      parentTraceId: body.approvalOriginTraceId ?? body.parentRequestId,
      clientId: auth.clientId!,
      agentId,
      eventType: "model_call_completed",
      action: { ...baseGovernanceAction(), modelId: completed.router.model, requestedCost: completed.costUsd },
      decision: outcome,
      policyId: policy?.policyId ?? undefined,
      policyVersion: policy?.policyVersion ?? undefined,
      findings: {
        dlpFlagCount: completed.flags.length,
        actionFlagCount: completed.actionFlags.length,
        ...(policy ? { reason: policy.reason, postGeneration: true } : {}),
      },
      costUsd: completed.costUsd,
    });
  };

  if (completed.actionFlags.length > 0) {
    let postGenPolicyResult;
    let heldResponseId: string | undefined;
    try {
      const postGenAction = { ...baseGovernanceAction(), modelId: completed.router.model, requestedCost: completed.costUsd };
      postGenPolicyResult = await evaluatePolicyEngine(postGenAction, {
        agentStatus: agent.status,
        dlpFlagCount: completed.flags.length,
        actionFlagCount: completed.actionFlags.length,
      });

      if (postGenPolicyResult.decision === "APPROVAL") {
        const held = await createHeldResponse({
          traceId,
          clientId: auth.clientId!,
          agentId,
          requestedBy: auth.userLabel,
          originalPrompt: body.prompt,
          responseText: completed.response,
          actionFlags: completed.actionFlags,
          policyId: postGenPolicyResult.policyId ?? undefined,
          policyVersion: postGenPolicyResult.policyVersion ?? undefined,
          reason: postGenPolicyResult.reason,
          costUsd: completed.costUsd,
        });
        heldResponseId = held.id;
      }
    } catch (error) {
      // The check did not finish: keep the cost on record, but not the unchecked reply.
      await addEvent({ ...completed, response: WITHHELD_UNCHECKED_REPLY });
      throw error;
    }

    if (postGenPolicyResult.decision === "BLOCK") {
      await saveOutcome("BLOCK", WITHHELD_BLOCKED_REPLY, postGenPolicyResult);
      return NextResponse.json({ status: "response_blocked", reason: postGenPolicyResult.reason, traceId, costUsd: completed.costUsd });
    }

    if (postGenPolicyResult.decision === "APPROVAL") {
      await saveOutcome("APPROVAL", WITHHELD_HELD_REPLY, postGenPolicyResult);
      return NextResponse.json({ status: "response_held_for_review", reason: postGenPolicyResult.reason, heldResponseId, traceId });
    }
  }

  await saveOutcome("ALLOW", completed.response);

  return NextResponse.json({ status: "completed", event });
}
