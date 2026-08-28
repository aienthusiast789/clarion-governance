import { randomUUID } from "crypto";
import { getPool, ensureSchema } from "./pgClient";
import { PolicyRecord, PolicyRuleRecord, PolicyCondition, GovernanceDecision, PolicyStatus } from "./types";

/**
 * Policy CRUD. "Update" doesn't exist here on purpose — per the spec's own
 * rule ("Policy changes create a new version"), changing a policy means
 * creating a new version row, not mutating an existing one. This is what
 * makes it possible for a governance_event recorded a year ago to
 * permanently show the exact policy_id + policy_version that produced its
 * decision, even after the policy has since changed many times.
 */

function rowToPolicy(row: Record<string, unknown>): PolicyRecord {
  return {
    id: row.id as string,
    policyId: row.policy_id as string,
    name: row.name as string,
    scope: row.scope as string,
    version: row.version as number,
    status: row.status as PolicyStatus,
    priority: row.priority as number,
    defaultDeny: row.default_deny as boolean,
    createdBy: (row.created_by as string) ?? null,
    createdAt: (row.created_at as Date).toISOString(),
  };
}

function rowToRule(row: Record<string, unknown>): PolicyRuleRecord {
  return {
    ruleId: row.rule_id as string,
    policyId: row.policy_id as string,
    policyVersion: row.policy_version as number,
    conditions: row.condition as PolicyCondition[],
    decision: row.decision as GovernanceDecision,
    priority: row.priority as number,
    reason: row.reason as string,
    enabled: row.enabled as boolean,
  };
}

export interface CreatePolicyRuleInput {
  conditions: PolicyCondition[];
  decision: GovernanceDecision;
  priority?: number;
  reason: string;
  enabled?: boolean;
}

export interface CreatePolicyInput {
  policyId: string;
  name: string;
  scope?: string;
  priority?: number;
  defaultDeny?: boolean;
  createdBy?: string;
  status?: PolicyStatus;
  rules: CreatePolicyRuleInput[];
}

/**
 * Creates a new version of a policy — version = (highest existing version
 * for this policyId) + 1, starting at 1 if this policyId has never been
 * seen. If the new version is 'active', any previously-active version of
 * the same policyId is archived, since only one version of a given policy
 * should be live at a time — otherwise "the current active version" would
 * be ambiguous during evaluation.
 */
export async function createPolicyVersion(input: CreatePolicyInput): Promise<{ policy: PolicyRecord; rules: PolicyRuleRecord[] }> {
  await ensureSchema();
  const pool = getPool();

  const maxVersionResult = await pool.query(
    "SELECT COALESCE(MAX(version), 0) as max_version FROM policies WHERE policy_id = $1",
    [input.policyId]
  );
  const newVersion = (maxVersionResult.rows[0].max_version as number) + 1;
  const status = input.status ?? "active";

  if (status === "active") {
    await pool.query(
      "UPDATE policies SET status = 'archived' WHERE policy_id = $1 AND status = 'active'",
      [input.policyId]
    );
  }

  const id = randomUUID();
  const policyResult = await pool.query(
    `INSERT INTO policies (id, policy_id, name, scope, version, status, priority, default_deny, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
    [id, input.policyId, input.name, input.scope ?? "global", newVersion, status, input.priority ?? 0, input.defaultDeny ?? false, input.createdBy ?? null]
  );

  const rules: PolicyRuleRecord[] = [];
  for (const ruleInput of input.rules) {
    const ruleId = randomUUID();
    const ruleResult = await pool.query(
      `INSERT INTO policy_rules (rule_id, policy_id, policy_version, condition, decision, priority, reason, enabled)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [
        ruleId,
        input.policyId,
        newVersion,
        JSON.stringify(ruleInput.conditions),
        ruleInput.decision,
        ruleInput.priority ?? 0,
        ruleInput.reason,
        ruleInput.enabled ?? true,
      ]
    );
    rules.push(rowToRule(ruleResult.rows[0]));
  }

  return { policy: rowToPolicy(policyResult.rows[0]), rules };
}

/** Every ACTIVE policy — the set the evaluator actually runs against. Ordered by priority DESC so callers never depend on insertion order (spec rule). */
export async function getActivePolicies(): Promise<PolicyRecord[]> {
  await ensureSchema();
  const result = await getPool().query(
    "SELECT * FROM policies WHERE status = 'active' ORDER BY priority DESC, created_at DESC"
  );
  return result.rows.map(rowToPolicy);
}

export async function getRulesForPolicy(policyId: string, version: number): Promise<PolicyRuleRecord[]> {
  await ensureSchema();
  const result = await getPool().query(
    "SELECT * FROM policy_rules WHERE policy_id = $1 AND policy_version = $2 AND enabled = true ORDER BY priority DESC",
    [policyId, version]
  );
  return result.rows.map(rowToRule);
}

/** Every version of every policy, most recent first — for an audit/history view, not evaluation. */
export async function listAllPolicyVersions(): Promise<PolicyRecord[]> {
  await ensureSchema();
  const result = await getPool().query("SELECT * FROM policies ORDER BY policy_id, version DESC");
  return result.rows.map(rowToPolicy);
}

export async function archivePolicy(policyId: string, version: number): Promise<boolean> {
  await ensureSchema();
  const result = await getPool().query(
    "UPDATE policies SET status = 'archived' WHERE policy_id = $1 AND version = $2 AND status = 'active' RETURNING id",
    [policyId, version]
  );
  return (result.rowCount ?? 0) > 0;
}
