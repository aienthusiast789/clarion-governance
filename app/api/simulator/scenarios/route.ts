import { NextRequest, NextResponse } from "next/server";
import { createScenario, listScenarios } from "@/lib/simulator";
import { isAdminAuthorized } from "@/lib/adminAuth";
import { GovernanceDecision } from "@/lib/types";

const VALID_DECISIONS: GovernanceDecision[] = ["ALLOW", "BLOCK", "APPROVAL"];

export async function GET(req: NextRequest) {
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const scenarios = await listScenarios();
  return NextResponse.json({ scenarios });
}

export async function POST(req: NextRequest) {
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await req.json();
  if (!body.name || !body.actionType || !body.agentId || !body.expectedDecision) {
    return NextResponse.json({ error: "name, actionType, agentId, and expectedDecision are required" }, { status: 400 });
  }
  if (!["model_call", "tool_call"].includes(body.actionType)) {
    return NextResponse.json({ error: 'actionType must be "model_call" or "tool_call"' }, { status: 400 });
  }
  if (!VALID_DECISIONS.includes(body.expectedDecision)) {
    return NextResponse.json({ error: `expectedDecision must be one of ${VALID_DECISIONS.join(", ")}` }, { status: 400 });
  }
  if (body.actionType === "tool_call" && !body.toolId) {
    return NextResponse.json({ error: "toolId is required for tool_call scenarios" }, { status: 400 });
  }

  const scenario = await createScenario(body);
  return NextResponse.json({ scenario });
}
