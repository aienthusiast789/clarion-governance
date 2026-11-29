import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { ReportRequest, PipelineEvent, GovernanceAction } from "@/lib/types";
import { calculateCost, calculateSessionRuntimeCost } from "@/lib/pricing";
import { scanForSensitiveData } from "@/lib/dlp";
import { scanForDestructiveActions } from "@/lib/actionSafety";
import { addEvent } from "@/lib/db";
import { textForStorage } from "@/lib/piiGate";
import { authenticate } from "@/lib/auth";
import { resolveOrRegisterAgent } from "@/lib/agents";
import { recordGovernanceEvent } from "@/lib/governanceEvents";

/**
 * Pattern B, step 2 — the client made their own model call (using the
 * router tier and optimized prompt from /api/check) and now reports back
 * what actually happened: which model, how many tokens, and the response
 * text. This is where cost gets calculated and the response gets DLP and
 * action-safety scanned, and the event lands in the same dashboard as
 * Pattern A events — the governance layer doesn't care which pattern
 * produced the data.
 *
 * Optionally accepts sessionActiveSeconds for Claude Managed Agents
 * sessions — see the doc comment on ReportRequest for the sourcing
 * requirement (must be Anthropic's own reported number, never computed
 * locally).
 *
 * Phase 1: requestToken (if the client kept it from /api/check) is reused
 * as the governance trace_id, so the check and the report correlate in
 * the unified governance_events stream. If a client calls /api/report
 * without ever calling /api/check first, a fresh trace_id is generated —
 * this route still works standalone, same as before Phase 1.
 */
export async function POST(req: NextRequest) {
  const auth = await authenticate(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: 401 });
  }

  const body = (await req.json()) as ReportRequest;
  if (!body.prompt || !body.response || !body.tier) {
    return NextResponse.json({ error: "prompt, response, and tier are required" }, { status: 400 });
  }
  if (typeof body.inputTokens !== "number" || typeof body.outputTokens !== "number") {
    return NextResponse.json(
      { error: "inputTokens and outputTokens are required and must be numbers" },
      { status: 400 }
    );
  }
  if (body.sessionActiveSeconds !== undefined) {
    if (typeof body.sessionActiveSeconds !== "number" || body.sessionActiveSeconds < 0) {
      return NextResponse.json(
        { error: "sessionActiveSeconds, if provided, must be a non-negative number sourced from Anthropic's session usage.active_seconds" },
        { status: 400 }
      );
    }
  }

  const agentId = body.agentId || "unnamed-agent";
  const traceId = body.requestToken || randomUUID();
  const agent = await resolveOrRegisterAgent(auth.clientId!, agentId);

  const tokenCostUsd = calculateCost(body.tier, body.inputTokens, body.outputTokens);
  const sessionRuntimeCostUsd =
    body.sessionActiveSeconds !== undefined ? calculateSessionRuntimeCost(body.sessionActiveSeconds) : undefined;
  const costUsd = tokenCostUsd + (sessionRuntimeCostUsd ?? 0);
  const promptFlags = scanForSensitiveData(body.prompt, "prompt");
  const responseFlags = scanForSensitiveData(body.response, "response");
  const actionFlags = scanForDestructiveActions(body.response, "response");

  const event: PipelineEvent = {
    id: randomUUID(),
    timestamp: new Date().toISOString(),
    clientId: auth.clientId!,
    agentId,
    source: "custom_agent",
    originalPrompt: textForStorage(body.prompt),
    optimizedPrompt: textForStorage(body.prompt),
    clarity: { ambiguous: false, reason: "Resolved in prior /api/check call" },
    router: {
      tier: body.tier,
      model: body.model,
      reason: "Client-reported (Pattern B)",
      score: 0,
      effort: "medium",
      effortReason: "Not determined by this service — client made the call themselves under Pattern B",
    },
    response: textForStorage(body.response),
    inputTokens: body.inputTokens,
    outputTokens: body.outputTokens,
    costUsd,
    flags: [...promptFlags, ...responseFlags],
    actionFlags,
    mocked: false,
    latencyMs: 0,
    ...(body.sessionActiveSeconds !== undefined ? { sessionActiveSeconds: body.sessionActiveSeconds, sessionRuntimeCostUsd } : {}),
  };

  await addEvent(event);

  const action: GovernanceAction = {
    traceId,
    timestamp: event.timestamp,
    actor: auth.clientId!,
    agentId,
    environment: agent.environment,
    actionType: "model_call",
    modelId: body.model,
    requestedCost: costUsd,
  };
  await recordGovernanceEvent({
    traceId,
    clientId: auth.clientId!,
    agentId,
    eventType: "model_call_completed",
    action,
    decision: "ALLOW",
    findings: { dlpFlagCount: event.flags.length, actionFlagCount: actionFlags.length },
    costUsd,
  });

  return NextResponse.json({ status: "logged", event });
}
