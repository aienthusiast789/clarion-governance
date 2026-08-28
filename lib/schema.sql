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
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_blocked_spawns_client_id ON blocked_spawns(client_id);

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
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_clarity_blocks_client_id ON clarity_blocks(client_id);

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
