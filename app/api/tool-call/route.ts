import { NextRequest, NextResponse } from "next/server";
import { evaluateToolCall } from "@/lib/toolGovernor";
import { authenticate } from "@/lib/auth";
import { ToolCallRequest, ToolActionClass } from "@/lib/types";

const VALID_ACTION_CLASSES: ToolActionClass[] = ["READ", "WRITE", "DELETE", "SEND_EXTERNAL", "CREATE_AGENT"];

/**
 * Tool-call governance — an agent (or its orchestrating code) submits an
 * INTENDED tool call here and asks "should I actually do this?" before
 * doing it, the same advisory shape as Pattern B's /api/check: Clarion
 * doesn't execute the tool itself (it has no real tool-execution layer —
 * this is a governance decision, not a proxy), it decides ALLOW/BLOCK/
 * APPROVAL and the caller is expected to respect that before invoking
 * the tool for real. "Enforcement must occur before the external side
 * effect" (spec) means before the CALLER's side effect, since that's the
 * only side effect that actually exists in this architecture.
 */
export async function POST(req: NextRequest) {
  const auth = await authenticate(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: 401 });
  }

  const body = (await req.json()) as ToolCallRequest;
  if (!body.toolId || !body.actionClass || !body.agentId) {
    return NextResponse.json({ error: "toolId, actionClass, and agentId are required" }, { status: 400 });
  }
  if (!VALID_ACTION_CLASSES.includes(body.actionClass)) {
    return NextResponse.json({ error: `invalid actionClass "${body.actionClass}" — must be one of ${VALID_ACTION_CLASSES.join(", ")}` }, { status: 400 });
  }

  const result = await evaluateToolCall(body, auth.clientId!, { requestedBy: auth.userLabel });
  return NextResponse.json(result);
}
