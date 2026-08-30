import { NextRequest, NextResponse } from "next/server";
import { dryRunPolicyEngine } from "@/lib/policyEngine";
import { isAdminAuthorized } from "@/lib/adminAuth";
import { GovernanceAction, AgentEnvironment } from "@/lib/types";

/**
 * Dry-run — evaluates policy against a hypothetical action with zero side
 * effects (no governance event recorded, nothing actually blocked or
 * allowed for real). This is what the spec means by "rules must be
 * testable before activation": you can see exactly what a policy WOULD
 * decide before it's live and actually gating real traffic.
 */
export async function POST(req: NextRequest) {
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await req.json();
  if (!body.agentId) {
    return NextResponse.json({ error: "agentId is required" }, { status: 400 });
  }

  const action: GovernanceAction = {
    traceId: "dry-run",
    timestamp: new Date().toISOString(),
    actor: "dry-run",
    agentId: body.agentId,
    environment: (body.environment as AgentEnvironment) ?? "production",
    // Was hardcoded to "model_call" — meaning this endpoint could never
    // actually test a tool_call policy at all, even though the Policy
    // Engine has supported toolActionClass as a condition field since
    // Phase 3. Found via a live test that should have triggered APPROVAL
    // and didn't. Now genuinely configurable, defaulting to model_call
    // only when the caller doesn't specify otherwise.
    actionType: body.actionType === "tool_call" ? "tool_call" : "model_call",
    toolActionClass: body.toolActionClass,
    toolId: body.toolId,
    destination: body.destination,
    modelId: body.modelId,
    requestedCost: body.requestedCost,
    dataClasses: body.dataClasses,
  };

  const result = await dryRunPolicyEngine(action, {
    agentStatus: body.agentStatus,
    dlpFlagCount: body.dlpFlagCount,
    clarityAmbiguous: body.clarityAmbiguous,
  });

  return NextResponse.json({ result, testedAction: action });
}
