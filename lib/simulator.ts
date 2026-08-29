import { randomUUID } from "crypto";
import { getPool, ensureSchema } from "./pgClient";
import { getAgent } from "./agents";
import { getTool } from "./tools";
import { evaluatePolicyEngine } from "./policyEngine";
import { evaluateToolCallDecision } from "./toolGovernor";
import { AttackScenario, ScenarioRunResult, GovernanceAction, GovernanceDecision, AgentEnvironment, ToolActionClass, AgentStatus } from "./types";

/**
 * Runs scenarios against the REAL, currently-configured policies and
 * tools — the whole point is answering "does my actual governance
 * configuration behave the way I intend, today," not testing against
 * fixtures. Genuinely non-destructive: uses read-only getAgent/getTool
 * (never resolveOrRegisterAgent, which would silently create an agent
 * record just from testing whether an unregistered one gets blocked —
 * exactly backwards for a simulator), never calls recordGovernanceEvent,
 * never creates a real approval. evaluatePolicyEngine was already pure
 * from Phase 2; evaluateToolCallDecision was extracted from
 * evaluateToolCall specifically to give the simulator a genuinely pure
 * version of the SAME tool-call decision logic real traffic uses.
 */

function rowToScenario(row: Record<string, unknown>): AttackScenario {
  return {
    id: row.id as string,
    name: row.name as string,
    description: (row.description as string) ?? null,
    actionType: row.action_type as "model_call" | "tool_call",
    agentId: row.agent_id as string,
    environment: row.environment as AgentEnvironment,
    toolId: (row.tool_id as string) ?? null,
    toolActionClass: (row.tool_action_class as ToolActionClass) ?? null,
    requestedCost: (row.requested_cost as number) ?? null,
    destination: (row.destination as string) ?? null,
    arguments: (row.arguments as Record<string, unknown>) ?? null,
    agentStatusOverride: (row.agent_status_override as AgentStatus) ?? null,
    expectedDecision: row.expected_decision as GovernanceDecision,
    createdAt: (row.created_at as Date).toISOString(),
  };
}

export interface CreateScenarioInput {
  name: string;
  description?: string;
  actionType: "model_call" | "tool_call";
  agentId: string;
  environment?: AgentEnvironment;
  toolId?: string;
  toolActionClass?: ToolActionClass;
  requestedCost?: number;
  destination?: string;
  arguments?: Record<string, unknown>;
  agentStatusOverride?: AgentStatus;
  expectedDecision: GovernanceDecision;
}

export async function createScenario(input: CreateScenarioInput): Promise<AttackScenario> {
  await ensureSchema();
  const id = randomUUID();
  const result = await getPool().query(
    `INSERT INTO attack_scenarios (id, name, description, action_type, agent_id, environment, tool_id, tool_action_class, requested_cost, destination, arguments, agent_status_override, expected_decision)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [
      id,
      input.name,
      input.description ?? null,
      input.actionType,
      input.agentId,
      input.environment ?? "production",
      input.toolId ?? null,
      input.toolActionClass ?? null,
      input.requestedCost ?? null,
      input.destination ?? null,
      input.arguments ? JSON.stringify(input.arguments) : null,
      input.agentStatusOverride ?? null,
      input.expectedDecision,
    ]
  );
  return rowToScenario(result.rows[0]);
}

export async function listScenarios(): Promise<AttackScenario[]> {
  await ensureSchema();
  const result = await getPool().query("SELECT * FROM attack_scenarios ORDER BY created_at DESC");
  return result.rows.map(rowToScenario);
}

export async function getScenario(id: string): Promise<AttackScenario | null> {
  await ensureSchema();
  const result = await getPool().query("SELECT * FROM attack_scenarios WHERE id = $1", [id]);
  return result.rowCount && result.rowCount > 0 ? rowToScenario(result.rows[0]) : null;
}

export async function deleteScenario(id: string): Promise<boolean> {
  await ensureSchema();
  const result = await getPool().query("DELETE FROM attack_scenarios WHERE id = $1", [id]);
  return (result.rowCount ?? 0) > 0;
}

/** The actual, side-effect-free execution — resolves the decision a scenario would produce right now, without touching real data. */
async function resolveActualDecision(scenario: AttackScenario, clientId: string): Promise<{ decision: GovernanceDecision; reason: string }> {
  const agent = await getAgent(clientId, scenario.agentId);
  const effectiveAgentStatus = scenario.agentStatusOverride ?? agent?.status;

  const action: GovernanceAction = {
    traceId: `simulation-${randomUUID()}`,
    timestamp: new Date().toISOString(),
    actor: clientId,
    agentId: scenario.agentId,
    environment: scenario.environment,
    actionType: scenario.actionType,
    toolActionClass: scenario.toolActionClass ?? undefined,
    toolId: scenario.toolId ?? undefined,
    requestedCost: scenario.requestedCost ?? undefined,
    destination: scenario.destination ?? undefined,
    arguments: scenario.arguments ?? undefined,
  };

  if (scenario.actionType === "model_call") {
    const result = await evaluatePolicyEngine(action, { agentStatus: effectiveAgentStatus });
    return { decision: result.decision, reason: result.reason };
  }

  // tool_call
  const tool = scenario.toolId ? await getTool(scenario.toolId) : null;
  const simulatedAgent = agent ? { ...agent, status: effectiveAgentStatus ?? agent.status } : null;
  const decision = await evaluateToolCallDecision(
    { toolId: scenario.toolId ?? "", actionClass: scenario.toolActionClass ?? "READ", destination: scenario.destination ?? undefined },
    action,
    simulatedAgent,
    tool,
    0
  );
  return { decision: decision.decision, reason: decision.reason };
}

export async function runScenario(scenario: AttackScenario, clientId: string): Promise<ScenarioRunResult> {
  await ensureSchema();
  const { decision: actualDecision, reason } = await resolveActualDecision(scenario, clientId);
  const passed = actualDecision === scenario.expectedDecision;

  const runId = randomUUID();
  const result = await getPool().query(
    `INSERT INTO attack_scenario_runs (id, scenario_id, scenario_name, expected_decision, actual_decision, passed, reason)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [runId, scenario.id, scenario.name, scenario.expectedDecision, actualDecision, passed, reason]
  );
  const row = result.rows[0];
  return {
    id: row.id,
    scenarioId: row.scenario_id,
    scenarioName: row.scenario_name,
    expectedDecision: row.expected_decision,
    actualDecision: row.actual_decision,
    passed: row.passed,
    reason: row.reason,
    ranAt: (row.ran_at as Date).toISOString(),
  };
}

export async function runAllScenarios(clientId: string): Promise<ScenarioRunResult[]> {
  const scenarios = await listScenarios();
  const results: ScenarioRunResult[] = [];
  for (const scenario of scenarios) {
    results.push(await runScenario(scenario, clientId));
  }
  return results;
}

export async function getRunHistory(scenarioId?: string): Promise<ScenarioRunResult[]> {
  await ensureSchema();
  const result = scenarioId
    ? await getPool().query("SELECT * FROM attack_scenario_runs WHERE scenario_id = $1 ORDER BY ran_at DESC LIMIT 100", [scenarioId])
    : await getPool().query("SELECT * FROM attack_scenario_runs ORDER BY ran_at DESC LIMIT 100");
  return result.rows.map((row) => ({
    id: row.id,
    scenarioId: row.scenario_id,
    scenarioName: row.scenario_name,
    expectedDecision: row.expected_decision,
    actualDecision: row.actual_decision,
    passed: row.passed,
    reason: row.reason,
    ranAt: (row.ran_at as Date).toISOString(),
  }));
}
