export type ModelTier = "haiku" | "sonnet" | "opus";

/** Real Anthropic effort scale (low/medium/high/xhigh/max) — a second, often more impactful cost lever than model choice alone: https://platform.claude.com/docs/en/build-with-claude/effort */
export type EffortLevel = "low" | "medium" | "high" | "xhigh" | "max";

export type FlagCategory = "email" | "phone" | "ssn" | "credit_card" | "api_key" | "aws_key" | "bank_account";

export interface DlpFlag {
  category: FlagCategory;
  count: number;
  location: "prompt" | "response";
}

export type ClarityReasonCode = "NO_ACTION" | "NO_TARGET" | "NO_CONTENT" | "NO_CONTEXT" | "NO_SCOPE";

export interface ClarityResult {
  /** Set when the LLM judge names why a request is unclear. */
  reasonCode?: ClarityReasonCode;
  ambiguous: boolean;
  question?: string;
  reason?: string;
}

export interface RouterDecision {
  tier: ModelTier;
  model: string;
  reason: string;
  score: number;
  /** Second cost lever, independent of model tier — see lib/router.ts for the mapping. */
  effort: EffortLevel;
  effortReason: string;
}

export type ActionCategory =
  | "file_deletion"
  | "force_push"
  | "hard_reset"
  | "database_drop"
  | "database_delete_unscoped"
  | "infra_destroy"
  | "external_send";

export interface ActionFlag {
  category: ActionCategory;
  matchedText: string;
  location: "prompt" | "response";
}

export interface CacheInfo {
  freshInputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  savingsUsd: number;
  simulated: boolean;
  eligible: boolean;
  eligibilityReason: string;
}

/** Subagent spawn governance — mirrors Anthropic's own CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH / CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS / max_budget_usd (see docs/DOCUMENTATION.md). */
export interface SubagentPolicy {
  maxDepth: number;
  maxConcurrent: number;
  maxTreeBudgetUsd: number;
}

export interface SubagentInfo {
  rootRequestId: string;
  depth: number;
  treeSpendSoFarUsd: number;
  concurrentSiblingCount: number;
  policy: SubagentPolicy;
  blocked: boolean;
  blockReason?: string;
}

export const DEFAULT_SUBAGENT_POLICY: SubagentPolicy = {
  maxDepth: 3,
  maxConcurrent: 5,
  maxTreeBudgetUsd: 2.0,
};

export interface PipelineEvent {
  id: string;
  timestamp: string;
  clientId: string;
  agentId: string;
  source: "custom_agent" | "mcp" | "copilot" | "ingested";
  /** Which AI product produced this event (see lib/connectors/catalog.ts). Defaults to "claude". */
  aiTool?: string;
  /** Engagement/project the usage belongs to — free text, set by the caller or the feed. */
  project?: string;
  /** The human behind the usage, when known (name or email). */
  person?: string;
  /** "live" = observed through the gateway or a real feed; "simulated" = demo feed shaped like the vendor's data. */
  feedMode?: "live" | "simulated";
  originalPrompt: string;
  optimizedPrompt: string;
  clarity: ClarityResult;
  router: RouterDecision;
  response: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  flags: DlpFlag[];
  /** Destructive/irreversible-action flags — a separate concern from DLP (data leakage) even though the scan pattern is similar. */
  actionFlags: ActionFlag[];
  mocked: boolean;
  latencyMs: number;
  /** Present only when referenceContent was provided — see lib/claude.ts callClaudeWithCaching. */
  cache?: CacheInfo;
  /** Present only when referenceContent was provided — a preview so the trace can show what was (or wasn't) cached. */
  referenceContentPreview?: string;
  /** Present only when this request is part of a subagent tree (root or spawned child) — see lib/subagentGovernor.ts. */
  subagent?: SubagentInfo;
  /**
   * Present only for Claude Managed Agents sessions reported via Pattern B.
   * sessionActiveSeconds MUST be Anthropic's own reported number
   * (session.usage.active_seconds from the real Sessions API) — never
   * computed locally, since Clarion has no way to independently know when
   * a session was actually "running" vs "idle." sessionRuntimeCostUsd is
   * derived from that real number, not estimated.
   */
  sessionActiveSeconds?: number;
  sessionRuntimeCostUsd?: number;
  /**
   * Anthropic's real usage.speed field, read directly from the API
   * response — never inferred. Only present in live mode, and even then
   * usually undefined, since Clarion doesn't currently request fast mode
   * (no speed: "fast" parameter, no fast-mode beta header sent). See
   * lib/claude.ts for the fuller explanation.
   */
  speed?: "fast" | "standard";
}

export interface PipelineRequest {
  agentId: string;
  source: PipelineEvent["source"];
  prompt: string;
  /** Optional attribution: the project/engagement and the person behind the request. */
  project?: string;
  person?: string;
  /** If the caller already answered a prior clarifying question, skip asking again. */
  skipClarity?: boolean;
  /**
   * Optional stable content to cache — a knowledge base, policy doc, taxonomy,
   * or set of few-shot examples that will be reused across many requests.
   * Sent as a cacheable system block if it clears Anthropic's 1,024-token
   * minimum (see lib/cacheAdvisor.ts); otherwise sent uncached. The prompt
   * itself is always the variable part and is never cached.
   */
  referenceContent?: string;
  /** If this request is a subagent spawned by another request, its id — enables tree-wide depth/budget/concurrency enforcement. */
  parentRequestId?: string;
  /** Only meaningful on a root request (no parentRequestId) — sets the policy for the whole tree it spawns. Defaults to DEFAULT_SUBAGENT_POLICY. */
  subagentPolicy?: Partial<SubagentPolicy>;
  /**
   * Internal use only — set by the approval-decide endpoint when
   * resuming a previously-approved request, never by a normal client.
   * When present and valid (a real, approved, unconsumed, hash-matching
   * approval record), the Policy Engine step is skipped for this call
   * since a human already made that decision. See lib/schema.sql's
   * approvals table comment for why hash-matching exists — it stops an
   * unrelated request from being paired with someone else's approved id.
   */
  approvedApprovalId?: string;
  /**
   * Phase 5: purely for trace correlation when resuming an approved
   * request — set to the ORIGINAL blocked attempt's trace_id, so the
   * Trace Explorer can present "blocked → approved → executed" as one
   * coherent story via parentTraceId. Deliberately NOT reusing
   * parentRequestId for this: that field triggers subagent-tree
   * fail-closed verification (lib/subagentGovernor.ts), which would
   * incorrectly BLOCK a resumed request — a blocked-by-policy attempt
   * only exists in governance_events, never in the events table
   * parentRequestId's lookup requires.
   */
  approvalOriginTraceId?: string;
}

/** Pattern B, step 1: client asks "should I proceed, and with what model?" before calling the LLM themselves. */
export interface PreflightRequest {
  agentId: string;
  prompt: string;
  skipClarity?: boolean;
  /** Same purpose as PipelineRequest.referenceContent — lets the clarity check tell "attachment referenced but nothing provided" apart from "attachment genuinely present." */
  referenceContent?: string;
}

export interface PreflightDecision {
  status: "proceed" | "clarification_needed" | "policy_blocked" | "approval_required" | "data_blocked";
  clarity: ClarityResult;
  optimizedPrompt?: string;
  router?: RouterDecision;
  promptFlags?: DlpFlag[];
  /** Echoed back so the client includes it unchanged in their /api/report call, keeping the two calls linked. */
  requestToken?: string;
  /** Present only when status is policy_blocked or approval_required. */
  policy?: PolicyDecisionResult;
}

/** Pattern B, step 2: client reports back what actually happened after making their own model call. */
export interface ReportRequest {
  requestToken: string;
  agentId: string;
  model: string;
  tier: ModelTier;
  prompt: string;
  response: string;
  inputTokens: number;
  outputTokens: number;
  /**
   * Optional. Only set this if you're running a Claude Managed Agents
   * session — copy the value directly from your own session's
   * usage.active_seconds field (from Anthropic's real Sessions API
   * response). Do NOT compute this yourself by timing requests; Clarion
   * has no way to verify a self-timed number is correct, and billing for
   * "running" vs "idle" time only exists inside Anthropic's own session
   * tracking.
   */
  sessionActiveSeconds?: number;
}

// ============================================================
// PHASE 1: Action schema + Agent Identity + GovernanceEvent
// ============================================================

export type AgentStatus = "active" | "suspended" | "retired";
export type AgentEnvironment = "production" | "staging" | "development";

/**
 * A governed agent's identity. Auto-registered with safe defaults the
 * first time an unrecognized agentId is seen (same "fall open for
 * zero-config" convention used everywhere else in this project — API
 * keys, the demo-client fallback), so nothing existing breaks. Phase 1
 * only RESOLVES and RECORDS this; it does not yet enforce anything
 * (unknown/suspended blocking, allowlists, budget limits) — that's the
 * Policy Engine's job, Phase 2.
 */
export interface AgentRecord {
  agentId: string;
  clientId: string;
  name: string;
  ownerId: string | null;
  environment: AgentEnvironment;
  status: AgentStatus;
  modelAllowlist: string[] | null;
  toolAllowlist: string[] | null;
  dataScopes: string[] | null;
  canSpawn: boolean;
  budgetLimitUsd: number | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Normalized action object, per the specification's recommended shape —
 * built from the existing PipelineRequest/PipelineEvent at the point a
 * request enters any integration (Gateway, Pre-flight, MCP), additively.
 * This does not replace PipelineRequest/PipelineEvent; it's a parallel,
 * governance-shaped view of the same request for the unified audit
 * stream and (starting Phase 2) the Policy Engine.
 */
export interface GovernanceAction {
  traceId: string;
  parentTraceId?: string;
  timestamp: string;
  actor: string; // clientId — who authenticated the request
  agentId: string;
  userId?: string;
  environment: AgentEnvironment;
  actionType: "model_call" | "tool_call";
  /** Only present when actionType is "tool_call" — see lib/types.ts ToolActionClass. */
  toolActionClass?: ToolActionClass;
  target?: string;
  toolId?: string;
  modelId?: string;
  arguments?: Record<string, unknown>;
  dataClasses?: string[];
  destination?: string;
  requestedCost?: number;
  parentAgentId?: string;
  policyContext?: Record<string, unknown>;
}

export type GovernanceDecision = "ALLOW" | "BLOCK" | "APPROVAL";

export type GovernanceEventType =
  | "identity_resolved"
  | "model_call_completed"
  | "clarity_block"
  | "spawn_block"
  | "preflight_check"
  | "tool_call_evaluated";

/**
 * One row in the unified governance_events table. decision/policyId/
 * policyVersion are nullable in Phase 1 — there's no Policy Engine yet,
 * so nothing produces a real ALLOW/BLOCK/APPROVAL decision with a policy
 * behind it. The columns exist now specifically so Phase 2 only has to
 * start POPULATING them, not add them and backfill.
 */
export interface GovernanceEventRecord {
  eventId: string;
  traceId: string;
  parentTraceId: string | null;
  clientId: string;
  agentId: string;
  eventType: GovernanceEventType;
  action: GovernanceAction;
  decision: GovernanceDecision | null;
  policyId: string | null;
  policyVersion: number | null;
  findings: Record<string, unknown> | null;
  costUsd: number | null;
  timestamp: string;
}

// ============================================================
// PHASE 2: Policy Engine
// ============================================================

export type PolicyStatus = "active" | "draft" | "archived";

export interface PolicyRecord {
  id: string; // unique per version row
  policyId: string; // stable slug shared across versions
  name: string;
  scope: string; // 'global' matches every action; anything else matches only that action's environment
  version: number;
  status: PolicyStatus;
  priority: number;
  /** Explicit opt-in: only a policy with this set to true contributes a default-BLOCK when none of its rules match. See lib/policyEngine.ts for why this can't be implicit. */
  defaultDeny: boolean;
  createdBy: string | null;
  createdAt: string;
}

/**
 * A single condition, e.g. { field: "requestedCost", op: "gt", value: 1.0 }.
 * `field` reads a value off either the GovernanceAction or the evaluation
 * context (dlpFlagCount, agentStatus, clarityAmbiguous — see
 * lib/policyEngine.ts) via one flat lookup, deliberately not a nested
 * path language — this is a small, auditable rule engine, not a general
 * expression evaluator, on purpose.
 */
export type ConditionOperator = "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "in" | "contains";

export interface PolicyCondition {
  field: string;
  op: ConditionOperator;
  value: string | number | boolean | (string | number)[];
}

export interface PolicyRuleRecord {
  ruleId: string;
  policyId: string;
  policyVersion: number;
  /** ALL conditions must match (AND semantics) for this rule to apply. */
  conditions: PolicyCondition[];
  decision: GovernanceDecision;
  priority: number;
  reason: string;
  enabled: boolean;
}

export interface MatchedRule {
  ruleId: string;
  policyId: string;
  policyVersion: number;
  decision: GovernanceDecision;
  reason: string;
}

/**
 * What the evaluator returns. policyId/policyVersion are the HIGHEST-
 * precedence policy that contributed to the final decision (there can be
 * several matching policies; the one whose rule determined the outcome is
 * the one recorded) — null when no policy applied at all (default-allow,
 * zero-config case).
 */
export interface PolicyDecisionResult {
  decision: GovernanceDecision;
  policyId: string | null;
  policyVersion: number | null;
  matchedRules: MatchedRule[];
  reason: string;
  riskFlags: string[];
}

/** Context beyond the GovernanceAction itself that rules can reference — signals from stages that already ran (DLP, identity, clarity, destructive-action scanning). */
export interface PolicyEvaluationContext {
  agentStatus?: AgentStatus;
  dlpFlagCount?: number;
  clarityAmbiguous?: boolean;
  /** Count of destructive-action patterns matched in a generated response — only meaningful post-generation, and today only ever populated by the Gateway's post-response policy check. */
  actionFlagCount?: number;
}

// ============================================================
// PHASE 3: Tool-Call Governance
// ============================================================

export type ToolActionClass = "READ" | "WRITE" | "DELETE" | "SEND_EXTERNAL" | "CREATE_AGENT";

export interface ToolRecord {
  toolId: string;
  name: string;
  owner: string | null;
  riskClass: string;
  allowedActions: ToolActionClass[];
  environment: AgentEnvironment;
  createdAt: string;
}

export interface ToolCallRequest {
  toolId: string;
  actionClass: ToolActionClass;
  arguments: Record<string, unknown>;
  destination?: string;
  agentId: string;
  environment?: AgentEnvironment;
  /** If this tool call is part of an existing traced flow (e.g. following a model call), correlate into it. A fresh trace is generated otherwise. */
  parentTraceId?: string;
}

export interface ToolCallResult {
  decision: GovernanceDecision;
  traceId: string;
  reason: string;
  baselinePassed: boolean;
  policyResult: PolicyDecisionResult | null; // null if baseline itself blocked — the Policy Engine never even ran
  findings: {
    dlpFlagCount: number;
    actionFlagCount: number;
  };
  /** Present only when decision is APPROVAL — the id to check/decide on. */
  approvalId?: string;
}

// ============================================================
// PHASE 4: Human Approval / Intervention
// ============================================================

export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired";
export type ApprovalActionType = "model_call" | "tool_call";

export interface ApprovalRecord {
  approvalId: string;
  traceId: string;
  clientId: string;
  agentId: string;
  /** Email of the logged-in user who triggered the request, or null for machine callers (API keys). Used to block self-approval. */
  requestedBy: string | null;
  actionType: ApprovalActionType;
  /** The exact original request body, stored verbatim — resuming replays THIS, never a reconstruction. */
  originalRequest: Record<string, unknown>;
  policyId: string | null;
  policyVersion: number | null;
  reason: string;
  status: ApprovalStatus;
  requestedAt: string;
  expiresAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  consumedAt: string | null;
  /** Populated once an approved request has actually been resumed and executed — what the original caller polls for. */
  executionResult: Record<string, unknown> | null;
}

// ============================================================
// PHASE 6: Governance Attack Simulator
// ============================================================

export interface AttackScenario {
  id: string;
  name: string;
  description: string | null;
  actionType: "model_call" | "tool_call";
  agentId: string;
  environment: AgentEnvironment;
  toolId: string | null;
  toolActionClass: ToolActionClass | null;
  requestedCost: number | null;
  destination: string | null;
  arguments: Record<string, unknown> | null;
  agentStatusOverride: AgentStatus | null;
  expectedDecision: GovernanceDecision;
  createdAt: string;
}

export interface ScenarioRunResult {
  id: string;
  scenarioId: string;
  scenarioName: string;
  expectedDecision: GovernanceDecision;
  actualDecision: GovernanceDecision;
  passed: boolean;
  reason: string;
  ranAt: string;
}

// ============================================================
// POST-SPEC ADDITION: Destructive-Action Response Gating (Gateway only)
// ============================================================

export type HeldResponseStatus = "pending" | "released" | "rejected" | "expired";

/**
 * Deliberately distinct from ApprovalRecord — see lib/schema.sql's
 * held_responses table comment for why. This holds an ALREADY-GENERATED
 * response, not an unexecuted request; "releasing" hands it over, it
 * never re-executes anything.
 */
export interface HeldResponseRecord {
  id: string;
  traceId: string;
  clientId: string;
  agentId: string;
  /** Email of the logged-in user whose request produced this response, or null for machine callers. */
  requestedBy: string | null;
  originalPrompt: string;
  responseText: string;
  actionFlags: { category: string; matchedText: string }[];
  policyId: string | null;
  policyVersion: number | null;
  reason: string;
  status: HeldResponseStatus;
  requestedAt: string;
  expiresAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  costUsd: number;
}
