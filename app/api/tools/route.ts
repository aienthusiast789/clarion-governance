import { NextRequest, NextResponse } from "next/server";
import { registerTool, listTools } from "@/lib/tools";
import { authorize } from "@/lib/access";
import { recordAudit } from "@/lib/auditLog";
import { ToolActionClass } from "@/lib/types";

const VALID_ACTION_CLASSES: ToolActionClass[] = ["READ", "WRITE", "DELETE", "SEND_EXTERNAL", "CREATE_AGENT"];

export async function GET(req: NextRequest) {
  const access = await authorize(req, "tools:read");
  if (!access.ok) return access.response;
  const tools = await listTools();
  return NextResponse.json({ tools });
}

/**
 * Register (or re-register, same tool_id updates in place — a tool isn't
 * versioned the way a policy is, since its allowed-actions list is
 * configuration, not a historical decision that needs preserving) a tool.
 * allowedActions defaults to ["READ"] if omitted — see lib/tools.ts for
 * why that's the safe default.
 */
export async function POST(req: NextRequest) {
  const access = await authorize(req, "tools:write");
  if (!access.ok) return access.response;
  const actor = access.actor;
  const body = await req.json();
  if (!body.toolId || !body.name) {
    return NextResponse.json({ error: "toolId and name are required" }, { status: 400 });
  }
  if (body.allowedActions) {
    for (const a of body.allowedActions) {
      if (!VALID_ACTION_CLASSES.includes(a)) {
        return NextResponse.json({ error: `invalid action class "${a}" — must be one of ${VALID_ACTION_CLASSES.join(", ")}` }, { status: 400 });
      }
    }
  }

  const tool = await registerTool({
    toolId: body.toolId,
    name: body.name,
    owner: body.owner,
    riskClass: body.riskClass,
    allowedActions: body.allowedActions,
    environment: body.environment,
  });
  await recordAudit({
    clientId: actor.clientId,
    actorType: actor.type,
    actorId: actor.label,
    actorRole: actor.role,
    action: "tool.register",
    targetType: "tool",
    targetId: String(body.toolId),
    details: { name: body.name, allowedActions: body.allowedActions ?? ["READ"] },
  });
  return NextResponse.json({ tool });
}
