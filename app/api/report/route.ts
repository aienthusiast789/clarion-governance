import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import {
  ReportRequest,
  PipelineEvent,
  GovernanceAction,
} from "@/lib/types";
import {
  calculateCost,
  calculateSessionRuntimeCost,
} from "@/lib/pricing";
import { scanForSensitiveData } from "@/lib/dlp";
import { scanForDestructiveActions } from "@/lib/actionSafety";
import { addEvent } from "@/lib/db";
import { authenticate } from "@/lib/auth";
import { resolveOrRegisterAgent } from "@/lib/agents";
import { recordGovernanceEvent } from "@/lib/governanceEvents";

type PatternBReportRequest = ReportRequest & {
  routerScore?: number;
  routerReason?: string;
  routerEffort?: "low" | "medium" | "high" | "xhigh" | "max";
  routerEffortReason?: string;
};

export async function POST(req: NextRequest) {
  const auth = await authenticate(req);

  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error },
      { status: 401 }
    );
  }

  const body =
    (await req.json()) as PatternBReportRequest;

  if (!body.prompt || !body.response || !body.tier) {
    return NextResponse.json(
      {
        error:
          "prompt, response, and tier are required",
      },
      { status: 400 }
    );
  }

  if (
    typeof body.inputTokens !== "number" ||
    typeof body.outputTokens !== "number"
  ) {
    return NextResponse.json(
      {
        error:
          "inputTokens and outputTokens are required and must be numbers",
      },
      { status: 400 }
    );
  }

  if (body.sessionActiveSeconds !== undefined) {
    if (
      typeof body.sessionActiveSeconds !== "number" ||
      body.sessionActiveSeconds < 0
    ) {
      return NextResponse.json(
        {
          error:
            "sessionActiveSeconds, if provided, must be a non-negative number sourced from Anthropic's session usage.active_seconds",
        },
        { status: 400 }
      );
    }
  }

  const agentId =
    body.agentId || "unnamed-agent";

  const traceId =
    body.requestToken || randomUUID();

  const agent = await resolveOrRegisterAgent(
    auth.clientId!,
    agentId
  );

  const tokenCostUsd = calculateCost(
    body.tier,
    body.inputTokens,
    body.outputTokens
  );

  const sessionRuntimeCostUsd =
    body.sessionActiveSeconds !== undefined
      ? calculateSessionRuntimeCost(
          body.sessionActiveSeconds
        )
      : undefined;

  const costUsd =
    tokenCostUsd +
    (sessionRuntimeCostUsd ?? 0);

  const promptFlags =
    scanForSensitiveData(
      body.prompt,
      "prompt"
    );

  const responseFlags =
    scanForSensitiveData(
      body.response,
      "response"
    );

  const actionFlags =
    scanForDestructiveActions(
      body.response,
      "response"
    );

  const event: PipelineEvent = {
    id: randomUUID(),

    timestamp:
      new Date().toISOString(),

    clientId: auth.clientId!,

    agentId,

    source: "custom_agent",

    originalPrompt: body.prompt,

    optimizedPrompt: body.prompt,

    clarity: {
      ambiguous: false,
      reason:
        "Resolved in prior /api/check call",
    },

    router: {
      tier: body.tier,

      model: body.model,

      reason:
        body.routerReason ||
        "Client-reported (Pattern B)",

      score:
        typeof body.routerScore === "number"
          ? body.routerScore
          : 0,

      effort:
        body.routerEffort ||
        "medium",

      effortReason:
        body.routerEffortReason ||
        "Routing metadata was not supplied by the Pattern B client",
    },

    response: body.response,

    inputTokens:
      body.inputTokens,

    outputTokens:
      body.outputTokens,

    costUsd,

    flags: [
      ...promptFlags,
      ...responseFlags,
    ],

    actionFlags,

    mocked: false,

    latencyMs: 0,

    ...(body.sessionActiveSeconds !== undefined
      ? {
          sessionActiveSeconds:
            body.sessionActiveSeconds,

          sessionRuntimeCostUsd,
        }
      : {}),
  };

  await addEvent(event);

  const action: GovernanceAction = {
    traceId,

    timestamp:
      event.timestamp,

    actor:
      auth.clientId!,

    agentId,

    environment:
      agent.environment,

    actionType:
      "model_call",

    modelId:
      body.model,

    requestedCost:
      costUsd,
  };

  await recordGovernanceEvent({
    traceId,

    clientId:
      auth.clientId!,

    agentId,

    eventType:
      "model_call_completed",

    action,

    decision:
      "ALLOW",

    findings: {
      dlpFlagCount:
        event.flags.length,

      actionFlagCount:
        actionFlags.length,
    },

    costUsd,
  });

  return NextResponse.json({
    status: "logged",
    event,
  });
}