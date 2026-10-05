-- Schema for the governance event log and API key store.
-- Applied automatically on first connection by lib/pgClient.ts (CREATE TABLE
-- IF NOT EXISTS) — no separate migration tool needed for an MVP this size.
-- If this grows past a handful of tables, switch to a real migration tool
-- (Drizzle, Prisma migrate) rather than continuing to hand-roll this file.

CREATE TABLE IF NOT EXISTS events (
  id UUID PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL,
  client_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  source TEXT NOT NULL,
  original_prompt TEXT NOT NULL,
  optimized_prompt TEXT NOT NULL,
  clarity JSONB NOT NULL,
  router JSONB NOT NULL,
  response TEXT NOT NULL,
  input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  cost_usd DOUBLE PRECISION NOT NULL,
  flags JSONB NOT NULL DEFAULT '[]',
  action_flags JSONB NOT NULL DEFAULT '[]',
  mocked BOOLEAN NOT NULL DEFAULT false,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  cache JSONB,
  reference_content_preview TEXT,
  subagent JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_events_client_id ON events(client_id);
CREATE INDEX IF NOT EXISTS idx_events_timestamp ON events(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_events_agent_id ON events(agent_id);

CREATE TABLE IF NOT EXISTS api_keys (
  id UUID PRIMARY KEY,
  client_id TEXT NOT NULL,
  label TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  key_prefix TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ,
  revoked BOOLEAN NOT NULL DEFAULT false,
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys(key_hash);

-- Blocked subagent spawn attempts, deliberately separate from the events
-- table. A blocked spawn never makes a model call — no tokens, no cost, no
-- response — so it doesn't fit the shape of a completed event. Recording
-- it here (rather than as a degenerate row in `events`) is what actually
-- makes the "subagent spawns blocked" dashboard stat possible: a blocked
-- attempt was never being written anywhere before, so that stat could
-- structurally never read anything but zero.
CREATE TABLE IF NOT EXISTS blocked_spawns (
  id UUID PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL,
  client_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  root_request_id TEXT NOT NULL,
  depth INTEGER NOT NULL,
  block_reason TEXT NOT NULL,
  tree_spend_so_far_usd DOUBLE PRECISION NOT NULL,
  trace_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Phase 5: this table already existed in production before trace
-- correlation existed at all — CREATE TABLE IF NOT EXISTS above is a
-- no-op against an already-existing table, so the column has to be added
-- explicitly here too, or a live deployment would never actually get it.
ALTER TABLE blocked_spawns ADD COLUMN IF NOT EXISTS trace_id TEXT;

CREATE INDEX IF NOT EXISTS idx_blocked_spawns_client_id ON blocked_spawns(client_id);
CREATE INDEX IF NOT EXISTS idx_blocked_spawns_trace_id ON blocked_spawns(trace_id);

-- Clarity-blocked attempts, same reasoning as blocked_spawns above: a
-- request flagged ambiguous never makes a model call and never reaches
-- addEvent(), so it was never being recorded anywhere — meaning the
-- dashboard's "clarity triggered" stat was structurally always 0, no
-- matter how many requests actually got blocked.
CREATE TABLE IF NOT EXISTS clarity_blocks (
  id UUID PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL,
  client_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  prompt TEXT NOT NULL,
  reason TEXT NOT NULL,
  question TEXT,
  trace_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE clarity_blocks ADD COLUMN IF NOT EXISTS trace_id TEXT;

CREATE INDEX IF NOT EXISTS idx_clarity_blocks_client_id ON clarity_blocks(client_id);
CREATE INDEX IF NOT EXISTS idx_clarity_blocks_trace_id ON clarity_blocks(trace_id);

-- ============================================================
-- PHASE 1: Action schema + Agent Identity + GovernanceEvent
-- ============================================================
-- Additive only — nothing above this line changes. The existing events /
-- blocked_spawns / clarity_blocks tables keep working exactly as before;
-- governance_events is a parallel, unified audit stream written alongside
-- them, not a replacement. See lib/governanceEvents.ts for why parallel-
-- write was chosen over migrating the existing tables outright.

-- Agent registry. agentId was previously free text typed by whoever called
-- the API — this gives it a real identity: owner, environment, lifecycle
-- status, and (not yet enforced — that's the Policy Engine, Phase 2)
-- allowlists, data scopes, spawn permission, and a budget limit.
CREATE TABLE IF NOT EXISTS agents (
  agent_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  name TEXT NOT NULL,
  owner_id TEXT,
  environment TEXT NOT NULL DEFAULT 'production',
  status TEXT NOT NULL DEFAULT 'active',
  model_allowlist JSONB,
  tool_allowlist JSONB,
  data_scopes JSONB,
  can_spawn BOOLEAN NOT NULL DEFAULT false,
  budget_limit_usd DOUBLE PRECISION,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, agent_id)
);

CREATE INDEX IF NOT EXISTS idx_agents_client_id ON agents(client_id);
CREATE INDEX IF NOT EXISTS idx_agents_status ON agents(status);

-- Unified governance event stream, correlated by trace_id/parent_trace_id
-- across every integration (Gateway, Pre-flight, MCP) and every stage
-- (identity resolution, policy decision — decision/policy_id/policy_version
-- are nullable in Phase 1 since the Policy Engine doesn't exist until
-- Phase 2, but the columns exist now so Phase 2 only needs to start
-- populating them, not add them).
CREATE TABLE IF NOT EXISTS governance_events (
  event_id UUID PRIMARY KEY,
  trace_id TEXT NOT NULL,
  parent_trace_id TEXT,
  client_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  action JSONB NOT NULL,
  decision TEXT,
  policy_id TEXT,
  policy_version INTEGER,
  findings JSONB,
  cost_usd DOUBLE PRECISION,
  timestamp TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_governance_events_trace_id ON governance_events(trace_id);
CREATE INDEX IF NOT EXISTS idx_governance_events_client_id ON governance_events(client_id);
CREATE INDEX IF NOT EXISTS idx_governance_events_agent_id ON governance_events(agent_id);
CREATE INDEX IF NOT EXISTS idx_governance_events_timestamp ON governance_events(timestamp DESC);

-- ============================================================
-- PHASE 2: Policy Engine
-- ============================================================
-- Policies are versioned by creating a NEW row per version, never
-- updating an existing one in place — this is what lets a historical
-- governance_event permanently reference the exact immutable policy
-- version that produced its decision (spec rule 13), rather than a
-- version number pointing at a policy that's since silently changed
-- underneath it. `policy_id` is a stable slug shared across a policy's
-- versions; `id` is the unique key for one specific version row.
CREATE TABLE IF NOT EXISTS policies (
  id UUID PRIMARY KEY,
  policy_id TEXT NOT NULL,
  name TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'global',
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active',
  priority INTEGER NOT NULL DEFAULT 0,
  -- Explicit opt-in for "protected scope, deny by default when nothing
  -- matches" (spec business rule). Defaults to false: a narrow policy
  -- that only exists to flag one condition (e.g. "cost > $1 -> APPROVAL")
  -- must not silently deny every request it doesn't happen to match —
  -- see lib/policyEngine.ts for the real-world case this caught during
  -- design (a demo policy would have blocked all normal cheap requests).
  default_deny BOOLEAN NOT NULL DEFAULT false,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_policies_policy_id ON policies(policy_id);
CREATE INDEX IF NOT EXISTS idx_policies_scope_status ON policies(scope, status);

-- One row per rule, belonging to a specific (policy_id, version) pair —
-- rules don't get their own independent versioning; they version along
-- with the policy they belong to, since a rule change IS a policy change.
CREATE TABLE IF NOT EXISTS policy_rules (
  rule_id UUID PRIMARY KEY,
  policy_id TEXT NOT NULL,
  policy_version INTEGER NOT NULL,
  condition JSONB NOT NULL,
  decision TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_policy_rules_policy ON policy_rules(policy_id, policy_version);

-- ============================================================
-- PHASE 3: Tool-Call Governance
-- ============================================================

-- Tool registry. allowed_actions defaults to READ-only — WRITE, DELETE,
-- SEND_EXTERNAL, and CREATE_AGENT all require explicit opt-in per tool,
-- same least-privilege convention as Agent.can_spawn defaulting to false
-- in Phase 1. This single field is what implements TWO spec business
-- rules at once: "unauthorized tools are BLOCKED" (a tool not permitting
-- an action class blocks it) and "destructive actions are BLOCKED by
-- default" (DELETE isn't in the default list).
CREATE TABLE IF NOT EXISTS tools (
  tool_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner TEXT,
  risk_class TEXT NOT NULL DEFAULT 'standard',
  allowed_actions JSONB NOT NULL DEFAULT '["READ"]',
  environment TEXT NOT NULL DEFAULT 'production',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- PHASE 4: Human Approval / Intervention
-- ============================================================

-- original_request is stored VERBATIM — the exact JSON body Clarion
-- received — so an approved action resumes the real original request,
-- not a reconstruction of it (spec business rule). original_request_hash
-- guards against a resubmitted request being paired with a DIFFERENT
-- approval id than the one that was actually granted for it.
-- consumed_at makes approval single-use — once resumed, it can't be
-- replayed to trigger execution a second time.
CREATE TABLE IF NOT EXISTS approvals (
  approval_id UUID PRIMARY KEY,
  trace_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  action_type TEXT NOT NULL, -- 'model_call' | 'tool_call'
  original_request JSONB NOT NULL,
  original_request_hash TEXT NOT NULL,
  policy_id TEXT,
  policy_version INTEGER,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected | expired
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  decided_by TEXT,
  decided_at TIMESTAMPTZ,
  decision_note TEXT,
  consumed_at TIMESTAMPTZ,
  execution_result JSONB
);

CREATE INDEX IF NOT EXISTS idx_approvals_client_id ON approvals(client_id);
CREATE INDEX IF NOT EXISTS idx_approvals_status ON approvals(status);

-- ============================================================
-- PHASE 5: Audit / Trace Explorer
-- ============================================================

-- Spec rule: "UI users cannot edit historical decision evidence." Making
-- this a hard database-level guarantee, not just an app-code convention —
-- no route in this codebase currently issues an UPDATE or DELETE against
-- governance_events, but a DB trigger means that stays true even if
-- future code tries to, rather than relying on nobody ever writing that
-- line by accident.
CREATE OR REPLACE FUNCTION prevent_governance_events_mutation() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'governance_events is append-only — % is not permitted', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS governance_events_append_only ON governance_events;
CREATE TRIGGER governance_events_append_only
  BEFORE UPDATE OR DELETE ON governance_events
  FOR EACH ROW EXECUTE FUNCTION prevent_governance_events_mutation();

-- ============================================================
-- PHASE 6: Governance Attack Simulator
-- ============================================================

-- A saved, reusable synthetic scenario — a hypothetical action plus the
-- decision it's expected to produce. This is what makes the simulator a
-- real regression suite for governance configuration rather than a
-- one-off dry-run tool: scenarios persist and can be re-run after a
-- policy changes, to catch "this used to be blocked and now isn't."
CREATE TABLE IF NOT EXISTS attack_scenarios (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  action_type TEXT NOT NULL, -- model_call | tool_call
  agent_id TEXT NOT NULL,
  environment TEXT NOT NULL DEFAULT 'production',
  tool_id TEXT,
  tool_action_class TEXT,
  requested_cost DOUBLE PRECISION,
  destination TEXT,
  arguments JSONB,
  -- Simulates "what if this agent were suspended" without touching the
  -- real agent record — a genuine attack scenario shouldn't require
  -- actually suspending a real agent just to test the rule.
  agent_status_override TEXT,
  expected_decision TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Run history, not just latest result — scenario_name is denormalized
-- (copied at run time) so a run record still makes sense even if the
-- scenario is later renamed or deleted.
CREATE TABLE IF NOT EXISTS attack_scenario_runs (
  id UUID PRIMARY KEY,
  scenario_id UUID NOT NULL,
  scenario_name TEXT NOT NULL,
  expected_decision TEXT NOT NULL,
  actual_decision TEXT NOT NULL,
  passed BOOLEAN NOT NULL,
  reason TEXT,
  ran_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_attack_scenario_runs_scenario_id ON attack_scenario_runs(scenario_id);

-- ============================================================
-- PHASE 7 (post-spec addition): Destructive-Action Response Gating — Gateway only
-- ============================================================

-- Deliberately NOT the approvals table. That table's whole lifecycle is
-- "store an UNEXECUTED request, approving RUNS it for the first time."
-- This is the opposite shape: the model call has already happened, the
-- cost is already spent, and what's being held back is an
-- ALREADY-GENERATED response. "Releasing" hands over something that
-- exists; it never re-executes anything. Conflating these two under one
-- table risks silently blurring two different real-world guarantees —
-- keeping them separate keeps each one's meaning exact.
--
-- Only reachable from the Gateway (/api/process) — Pre-flight and MCP
-- structurally can't support this, since Clarion never sees the response
-- in either of those paths (see docs/DOCUMENTATION.md for why).
CREATE TABLE IF NOT EXISTS held_responses (
  id UUID PRIMARY KEY,
  trace_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  original_prompt TEXT NOT NULL,
  response_text TEXT NOT NULL,
  action_flags JSONB NOT NULL,
  policy_id TEXT,
  policy_version INTEGER,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | released | rejected | expired
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  decided_by TEXT,
  decided_at TIMESTAMPTZ,
  decision_note TEXT,
  -- The cost was already incurred generating this response, regardless
  -- of whether it's ultimately released or rejected — recorded here so
  -- that's never lost or implied to be refundable.
  cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_held_responses_client_id ON held_responses(client_id);
CREATE INDEX IF NOT EXISTS idx_held_responses_status ON held_responses(status);

-- ============================================================
-- IDENTITY: users, sessions, roles
-- ============================================================
-- Real user accounts replace the single shared ADMIN_KEY for anything a
-- human does. `client_id` is the user's organization/tenant — a logged-in
-- user only ever sees data for their own client_id, the same boundary API
-- keys already enforce for machine callers.
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'approver', 'auditor', 'viewer')),
  client_id TEXT NOT NULL DEFAULT 'default-org',
  active BOOLEAN NOT NULL DEFAULT true,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Server-side sessions: only the SHA-256 of the random session token is
-- stored, so a database leak does not yield usable sessions, and a session
-- can be revoked instantly (deactivate a user, change a role, log out).
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ip TEXT,
  user_agent TEXT
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

-- Who asked for an approval-gated action, when the request came from a
-- logged-in user (NULL for machine callers using an API key). This is what
-- makes "you cannot approve your own request" enforceable.
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS requested_by TEXT;

-- ============================================================
-- ADMIN AUDIT LOG: who changed governance itself
-- ============================================================
-- governance_events records what AGENTS did. This records what HUMANS did to
-- the governance system: logins, role changes, key and policy changes,
-- approval decisions, retention purges. Each row stores the hash of the
-- previous row, so any edit, deletion or reordering breaks the chain and is
-- detectable by verifyAuditChain() in lib/auditLog.ts. The trigger below
-- makes the table append-only at the database level. Unlike
-- governance_events, nothing is allowed to purge it.
CREATE TABLE IF NOT EXISTS audit_log (
  seq BIGSERIAL PRIMARY KEY,
  id UUID NOT NULL UNIQUE,
  ts TIMESTAMPTZ NOT NULL,
  client_id TEXT,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_role TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  details JSONB,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_log_ts ON audit_log(ts DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_actor ON audit_log(actor_id);

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only — % is not permitted', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_log_append_only ON audit_log;
CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();

-- Same self-approval guard as approvals: who triggered the request that produced this held response.
ALTER TABLE held_responses ADD COLUMN IF NOT EXISTS requested_by TEXT;


-- ---------------------------------------------------------------------------
-- AI estate: which AI product an event came from, for which project, by whom.
-- Additive only (ADD COLUMN IF NOT EXISTS) so existing databases upgrade in place.
-- "source" (above) is the integration path (custom agent, MCP, ingested log);
-- "ai_tool" is the AI product itself (Claude, M365 Copilot, ChatGPT, ...).
-- ---------------------------------------------------------------------------
ALTER TABLE events ADD COLUMN IF NOT EXISTS ai_tool TEXT NOT NULL DEFAULT 'claude';
ALTER TABLE events ADD COLUMN IF NOT EXISTS project TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS person TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS feed_mode TEXT NOT NULL DEFAULT 'live';
UPDATE events SET ai_tool = 'm365_copilot', feed_mode = 'live' WHERE source = 'copilot' AND ai_tool = 'claude';
CREATE INDEX IF NOT EXISTS idx_events_ai_tool ON events(ai_tool);

-- AI asset registry: the inventory of AI systems the organization knows about.
CREATE TABLE IF NOT EXISTS ai_assets (
  id UUID PRIMARY KEY,
  client_id TEXT NOT NULL,
  name TEXT NOT NULL,
  ai_tool TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'assistant',
  vendor TEXT NOT NULL DEFAULT '',
  owner_name TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  project TEXT,
  data_sensitivity TEXT NOT NULL DEFAULT 'internal',
  risk_tier TEXT NOT NULL DEFAULT 'limited',
  risk_rationale TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'approved',
  enforcement TEXT NOT NULL DEFAULT 'observe',
  last_review DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_assets_client ON ai_assets(client_id);
