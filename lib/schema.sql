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
