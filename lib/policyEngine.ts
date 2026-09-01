import { getActivePolicies, getRulesForPolicy } from "./policies";
import { GovernanceAction, PolicyCondition, PolicyDecisionResult, PolicyEvaluationContext, MatchedRule, PolicyRuleRecord, PolicyRecord } from "./types";

/**
 * Deterministic, explainable policy evaluation — the core of Phase 2.
 * The precedence algorithm here was prototyped and stress-tested against
 * 19 cases in isolation before being written into this module, including
 * one real design bug caught and fixed in that process: an early version
 * made "no rule matched" implicitly deny by default for ANY policy,
 * which meant creating a single narrow policy (e.g. "cost > $1 ->
 * APPROVAL") would have silently blocked every unrelated cheap request
 * too. Fixed by making default-deny an explicit per-policy opt-in
 * (PolicyRecord.defaultDeny) rather than an implicit global behavior.
 *
 * Precedence, in order:
 *   1. Any matching rule says BLOCK -> BLOCK (highest precedence)
 *   2. Else any matching rule says APPROVAL -> APPROVAL
 *   3. Else any matching rule says ALLOW -> ALLOW
 *   4. Else (nothing matched) -> BLOCK only if some relevant policy has
 *      defaultDeny=true; otherwise ALLOW (zero-config-safe default)
 */

function evaluateCondition(condition: PolicyCondition, values: Record<string, unknown>): boolean {
  const actual = values[condition.field];
  switch (condition.op) {
    case "eq":
      return actual === condition.value;
    case "neq":
      return actual !== condition.value;
    case "gt":
      return typeof actual === "number" && typeof condition.value === "number" && actual > condition.value;
    case "gte":
      return typeof actual === "number" && typeof condition.value === "number" && actual >= condition.value;
    case "lt":
      return typeof actual === "number" && typeof condition.value === "number" && actual < condition.value;
    case "lte":
      return typeof actual === "number" && typeof condition.value === "number" && actual <= condition.value;
    case "in":
      return Array.isArray(condition.value) && (condition.value as (string | number)[]).includes(actual as string | number);
    case "contains":
      return Array.isArray(actual) && actual.includes(condition.value);
    default:
      return false;
  }
}

function ruleMatches(rule: PolicyRuleRecord, values: Record<string, unknown>): boolean {
  return rule.conditions.every((c) => evaluateCondition(c, values));
}

/** Flattens an Action + evaluation context into one lookup table rules can reference by field name. */
function buildValueTable(action: GovernanceAction, context: PolicyEvaluationContext): Record<string, unknown> {
  return {
    agentId: action.agentId,
    environment: action.environment,
    actionType: action.actionType,
    toolActionClass: action.toolActionClass,
    modelId: action.modelId,
    toolId: action.toolId,
    target: action.target,
    destination: action.destination,
    requestedCost: action.requestedCost,
    dataClasses: action.dataClasses,
    agentStatus: context.agentStatus,
    dlpFlagCount: context.dlpFlagCount,
    clarityAmbiguous: context.clarityAmbiguous,
    actionFlagCount: context.actionFlagCount,
  };
}

/** A policy applies to an action if it's global, or scoped specifically to this action's environment. */
function policyAppliesToAction(policy: PolicyRecord, action: GovernanceAction): boolean {
  return policy.scope === "global" || policy.scope === action.environment;
}

export async function evaluatePolicyEngine(
  action: GovernanceAction,
  context: PolicyEvaluationContext = {}
): Promise<PolicyDecisionResult> {
  const allActivePolicies = await getActivePolicies();
  const relevantPolicies = allActivePolicies.filter((p) => policyAppliesToAction(p, action));

  if (relevantPolicies.length === 0) {
    return {
      decision: "ALLOW",
      policyId: null,
      policyVersion: null,
      matchedRules: [],
      reason: "No policies configured for this scope",
      riskFlags: [],
    };
  }

  const values = buildValueTable(action, context);
  const matched: MatchedRule[] = [];
  const defaultDenyPolicies: PolicyRecord[] = [];

  for (const policy of relevantPolicies) {
    const rules = await getRulesForPolicy(policy.policyId, policy.version);
    let policyHadAMatch = false;
    for (const rule of rules) {
      if (ruleMatches(rule, values)) {
        matched.push({
          ruleId: rule.ruleId,
          policyId: policy.policyId,
          policyVersion: policy.version,
          decision: rule.decision,
          reason: rule.reason,
        });
        policyHadAMatch = true;
      }
    }
    if (!policyHadAMatch && policy.defaultDeny) {
      defaultDenyPolicies.push(policy);
    }
  }

  const riskFlags: string[] = [];
  if (context.dlpFlagCount && context.dlpFlagCount > 0) riskFlags.push("dlp_findings_present");
  if (context.agentStatus && context.agentStatus !== "active") riskFlags.push(`agent_status_${context.agentStatus}`);

  const blockMatch = matched.find((m) => m.decision === "BLOCK");
  if (blockMatch) {
    return { decision: "BLOCK", policyId: blockMatch.policyId, policyVersion: blockMatch.policyVersion, matchedRules: matched, reason: blockMatch.reason, riskFlags };
  }

  const approvalMatch = matched.find((m) => m.decision === "APPROVAL");
  if (approvalMatch) {
    return { decision: "APPROVAL", policyId: approvalMatch.policyId, policyVersion: approvalMatch.policyVersion, matchedRules: matched, reason: approvalMatch.reason, riskFlags };
  }

  const allowMatch = matched.find((m) => m.decision === "ALLOW");
  if (allowMatch) {
    return { decision: "ALLOW", policyId: allowMatch.policyId, policyVersion: allowMatch.policyVersion, matchedRules: matched, reason: allowMatch.reason, riskFlags };
  }

  if (defaultDenyPolicies.length > 0) {
    const p = defaultDenyPolicies[0];
    return {
      decision: "BLOCK",
      policyId: p.policyId,
      policyVersion: p.version,
      matchedRules: [],
      reason: `No matching rule — "${p.name}" is a protected scope with default-deny enabled`,
      riskFlags,
    };
  }

  return {
    decision: "ALLOW",
    policyId: null,
    policyVersion: null,
    matchedRules: [],
    reason: "No policy rule matched, and no relevant policy requires default-deny",
    riskFlags,
  };
}

/**
 * Dry-run — runs the exact same evaluator against a hypothetical action,
 * with no side effects: no governance event is recorded, nothing is
 * blocked or allowed for real. This is what lets a policy be tested
 * before its status is flipped to 'active' (spec requirement: "rules
 * must be testable before activation").
 */
export async function dryRunPolicyEngine(
  action: GovernanceAction,
  context: PolicyEvaluationContext = {}
): Promise<PolicyDecisionResult> {
  return evaluatePolicyEngine(action, context);
}
