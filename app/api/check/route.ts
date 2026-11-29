import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { PreflightRequest, PreflightDecision, GovernanceAction } from "@/lib/types";
import { checkClarity } from "@/lib/clarity";
import { optimizePrompt } from "@/lib/optimizer";
import { routeRequest } from "@/lib/router";
import { applyPiiGate, PII_BLOCK_REASON } from "@/lib/piiGate";
import { authenticate } from "@/lib/auth";
import { resolveOrRegisterAgent } from "@/lib/agents";
import { recordGovernanceEvent } from "@/lib/governanceEvents";
import { evaluatePolicyEngine } from "@/lib/policyEngine";
import { calculateCost, estimateTokens } from "@/lib/pricing";

/**
 * Pattern B, step 1 — pre-flight check. The client keeps making their own
 * model calls with their own API key; they just ask this endpoint first:
 * "is this request clear, which model tier should I use, and does the
 * prompt contain anything sensitive?" No model call happens here, so no
 * inference cost is incurred by this service — only by the client's own
 * call afterward, which they then report via /api/report.
 *
 * This is the integration pattern security-conscious clients actually
 * want: their AI traffic never leaves their own infrastructure, but they
 * still get governance decisions from a shared, auditable source.
 *
 * Phase 1: requestToken now doubles as the governance trace_id, linking
 * this check to the /api/report call that follows it — the same
 * "reuse an existing correlator instead of inventing a new one" choice
 * made in the Gateway route.
 */
export async function POST(req: NextRequest) {
  const auth = await authenticate(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: 401 });
  }

  const body = (await req.json()) as PreflightRequest;
  if (!body.prompt || !body.prompt.trim()) {
    return NextResponse.json({ error: "prompt is required" }, { status: 400 });
  }

  const agentId = body.agentId || "unnamed-agent";
  const traceId = randomUUID();
  const agent = await resolveOrRegisterAgent(auth.clientId!, agentId);

  const baseGovernanceAction = (): GovernanceAction => ({
    traceId,
    timestamp: new Date().toISOString(),
    actor: auth.clientId!,
    agentId,
    environment: agent.environment,
    actionType: "model_call",
  });

  // Same pre-model data gate as the Gateway. The client makes its own model
  // call in this pattern, so it must respect this result; we cannot force it to.
  const gate = applyPiiGate(body.prompt, body.referenceContent);
  if (!gate.allowed) {
    await recordGovernanceEvent({
      traceId,
      clientId: auth.clientId!,
      agentId,
      eventType: "preflight_check",
      action: baseGovernanceAction(),
      decision: "BLOCK",
      findings: { reason: PII_BLOCK_REASON, dataGate: gate.mode, flags: gate.flags },
      costUsd: 0,
    });
    const blocked: PreflightDecision = {
      status: "data_blocked",
      clarity: { ambiguous: false, reason: PII_BLOCK_REASON },
      promptFlags: gate.flags,
    };
    return NextResponse.json(blocked);
  }
  body.prompt = gate.prompt;
  if (gate.referenceContent !== undefined) body.referenceContent = gate.referenceContent;
  const promptFlags = gate.flags;

  const clarity = body.skipClarity
    ? { ambiguous: false, reason: "Clarification already provided by caller" }
    : await checkClarity(body.prompt, body.referenceContent);

  if (clarity.ambiguous) {
    await recordGovernanceEvent({
      traceId,
      clientId: auth.clientId!,
      agentId,
      eventType: "clarity_block",
      action: baseGovernanceAction(),
      decision: "BLOCK",
      findings: { reason: clarity.reason, question: clarity.question },
      costUsd: 0,
    });
    const decision: PreflightDecision = { status: "clarification_needed", clarity, promptFlags };
    return NextResponse.json(decision);
  }

  const { optimized } = optimizePrompt(body.prompt);
  const router = routeRequest(optimized);

  // Phase 2: same evaluatePolicyEngine as the Gateway — one decision
  // engine, not a separate one per integration (spec rule 9). Pattern B's
  // "external side effect" is the client's own upcoming model call, so
  // this is enforced here, before /api/check tells them to proceed —
  // exactly the same "before, not after" principle as the Gateway.
  const estimatedCost = calculateCost(router.tier, estimateTokens(body.prompt), 1024);
  const policyAction = { ...baseGovernanceAction(), modelId: router.model, requestedCost: estimatedCost };
  const policyResult = await evaluatePolicyEngine(policyAction, {
    agentStatus: agent.status,
    dlpFlagCount: promptFlags.length,
    clarityAmbiguous: false,
  });

  if (policyResult.decision === "BLOCK" || policyResult.decision === "APPROVAL") {
    await recordGovernanceEvent({
      traceId,
      clientId: auth.clientId!,
      agentId,
      eventType: "preflight_check",
      action: policyAction,
      decision: policyResult.decision,
      policyId: policyResult.policyId ?? undefined,
      policyVersion: policyResult.policyVersion ?? undefined,
      findings: { reason: policyResult.reason, matchedRules: policyResult.matchedRules },
      costUsd: 0,
    });
    const decision: PreflightDecision = {
      status: policyResult.decision === "BLOCK" ? "policy_blocked" : "approval_required",
      clarity,
      policy: policyResult,
    };
    return NextResponse.json(decision);
  }

  await recordGovernanceEvent({
    traceId,
    clientId: auth.clientId!,
    agentId,
    eventType: "preflight_check",
    action: { ...baseGovernanceAction(), modelId: router.model },
    decision: "ALLOW",
    findings: { dlpFlagCount: promptFlags.length },
    costUsd: 0, // no model call happened in this service — the client's own call, reported separately via /api/report, is where real cost is recorded
  });

  const decision: PreflightDecision = {
    status: "proceed",
    clarity,
    optimizedPrompt: optimized,
    router,
    promptFlags,
    // The client should send this exact token back in their /api/report
    // call so the two requests can be linked in the audit trail — now
    // also the governance trace_id for the same purpose.
    requestToken: traceId,
  };
  return NextResponse.json(decision);
}
