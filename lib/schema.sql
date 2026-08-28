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
