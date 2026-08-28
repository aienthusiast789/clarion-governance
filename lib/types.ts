export type ModelTier = "haiku" | "sonnet" | "opus";

/** Real Anthropic effort scale (low/medium/high/xhigh/max) — a second, often more impactful cost lever than model choice alone: https://platform.claude.com/docs/en/build-with-claude/effort */
export type EffortLevel = "low" | "medium" | "high" | "xhigh" | "max";

export type FlagCategory = "email" | "phone" | "ssn" | "credit_card" | "api_key" | "aws_key";

export interface DlpFlag {
  category: FlagCategory;
  count: number;
  location: "prompt" | "response";
}

export interface ClarityResult {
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
  source: "custom_agent" | "mcp" | "copilot";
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
  status: "proceed" | "clarification_needed";
  clarity: ClarityResult;
  optimizedPrompt?: string;
  router?: RouterDecision;
  promptFlags?: DlpFlag[];
  /** Echoed back so the client includes it unchanged in their /api/report call, keeping the two calls linked. */
  requestToken?: string;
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
  actionType: "model_call" | "tool_call"; // only model_call exists until Phase 3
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
  | "preflight_check";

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
