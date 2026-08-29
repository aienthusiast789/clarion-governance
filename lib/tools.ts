import { getPool, ensureSchema } from "./pgClient";
import { ToolRecord, ToolActionClass, AgentEnvironment } from "./types";

/**
 * Tool registry. New tools default to allowedActions=["READ"] only —
 * WRITE, DELETE, SEND_EXTERNAL, and CREATE_AGENT all require explicit
 * opt-in per tool. This is what makes "destructive actions are BLOCKED
 * by default" true without any special-case logic: DELETE simply isn't
 * in the default list, so it's blocked the same way any other
 * unauthorized action class would be. See lib/toolGovernor.ts for how
 * this gets enforced.
 */

function rowToTool(row: Record<string, unknown>): ToolRecord {
  return {
    toolId: row.tool_id as string,
    name: row.name as string,
    owner: (row.owner as string) ?? null,
    riskClass: row.risk_class as string,
    allowedActions: row.allowed_actions as ToolActionClass[],
    environment: row.environment as AgentEnvironment,
    createdAt: (row.created_at as Date).toISOString(),
  };
}

export interface RegisterToolInput {
  toolId: string;
  name: string;
  owner?: string;
  riskClass?: string;
  allowedActions?: ToolActionClass[];
  environment?: AgentEnvironment;
}

export async function registerTool(input: RegisterToolInput): Promise<ToolRecord> {
  await ensureSchema();
  const result = await getPool().query(
    `INSERT INTO tools (tool_id, name, owner, risk_class, allowed_actions, environment)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (tool_id) DO UPDATE SET
       name = $2, owner = $3, risk_class = $4, allowed_actions = $5, environment = $6
     RETURNING *`,
    [
      input.toolId,
      input.name,
      input.owner ?? null,
      input.riskClass ?? "standard",
      JSON.stringify(input.allowedActions ?? ["READ"]),
      input.environment ?? "production",
    ]
  );
  return rowToTool(result.rows[0]);
}

export async function getTool(toolId: string): Promise<ToolRecord | null> {
  await ensureSchema();
  const result = await getPool().query("SELECT * FROM tools WHERE tool_id = $1", [toolId]);
  return result.rowCount && result.rowCount > 0 ? rowToTool(result.rows[0]) : null;
}

export async function listTools(): Promise<ToolRecord[]> {
  await ensureSchema();
  const result = await getPool().query("SELECT * FROM tools ORDER BY created_at DESC");
  return result.rows.map(rowToTool);
}
