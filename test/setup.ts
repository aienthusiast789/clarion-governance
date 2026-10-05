import { beforeEach, afterAll } from "vitest";

// Point at a real, separate test database — never the dev database — so
// the suite runs against actual Postgres (catching real SQL bugs, not just
// TypeScript-level ones) without any risk of touching real dev data.
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL || "postgresql://postgres:postgres@localhost:5432/clarion_test";

// Make sure ANTHROPIC_API_KEY is unset during tests unless a specific test
// sets it itself — this keeps the whole suite in deterministic mock mode.
delete process.env.ANTHROPIC_API_KEY;
delete process.env.API_KEYS;
delete process.env.ADMIN_KEY;

beforeEach(async () => {
  (await import("@/lib/rateLimit")).resetRateLimits();
  const { getPool, ensureSchema } = await import("@/lib/pgClient");
  await ensureSchema();
  // TRUNCATE instead of re-creating tables — much faster across ~70 tests,
  // and RESTART IDENTITY / CASCADE keeps things clean between tests without
  // needing to re-run schema.sql each time.
  await getPool().query(
    "TRUNCATE users, sessions, audit_log, events, api_keys, blocked_spawns, clarity_blocks, agents, governance_events, policies, policy_rules, tools, approvals, attack_scenarios, attack_scenario_runs, held_responses, ai_assets RESTART IDENTITY CASCADE"
  );
});

afterAll(async () => {
  const { getPool } = await import("@/lib/pgClient");
  await getPool().end();
});
