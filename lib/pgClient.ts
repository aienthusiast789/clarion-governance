import { Pool } from "pg";
import fs from "fs";
import path from "path";

/**
 * Real Postgres connection, replacing the flat-JSON-file storage this
 * project started with. DATABASE_URL is the one thing that must be set in
 * the hosting platform's dashboard (Render, Railway, etc. all inject this
 * automatically when you provision a managed Postgres addon) — never
 * commit it, see .env.example.
 *
 * Falls back to a local connection string for zero-config local dev,
 * matching the "fall open" pattern used elsewhere in this project (API
 * keys, Copilot connector) — assumes a local Postgres on the default port
 * with a database named clarion_dev, which is what the README's local
 * setup instructions create.
 *
 * The global-singleton pattern below is necessary specifically because of
 * Next.js dev-mode hot module reloading: without it, every file save would
 * create a new connection pool without closing the old one, and a local
 * Postgres would run out of connections within a few minutes of active
 * development. This is a well-known Next.js + Postgres pitfall, not
 * over-engineering for its own sake.
 */

declare global {
  // eslint-disable-next-line no-var
  var __pgPool: Pool | undefined;
  // eslint-disable-next-line no-var
  var __schemaReady: Promise<void> | undefined;
}

function createPool(): Pool {
  const connectionString =
    process.env.DATABASE_URL || "postgresql://postgres:postgres@localhost:5432/clarion_dev";
  return new Pool({
    connectionString,
    // Most managed Postgres providers (Render, Railway, Neon, Supabase)
    // require SSL and reject a plain connection; local dev Postgres has no
    // SSL configured at all. This detects which one we're talking to
    // rather than hardcoding either assumption.
    ssl: connectionString.includes("localhost") ? false : { rejectUnauthorized: false },
  });
}

export function getPool(): Pool {
  if (!global.__pgPool) {
    global.__pgPool = createPool();
  }
  return global.__pgPool;
}

async function applySchema(): Promise<void> {
  const schemaPath = path.join(process.cwd(), "lib", "schema.sql");
  const schema = fs.readFileSync(schemaPath, "utf-8");
  await getPool().query(schema);
}

/**
 * Ensures tables exist before any query runs, without re-running the
 * CREATE TABLE IF NOT EXISTS statements on every single request — cached
 * as a singleton promise so concurrent requests during startup all await
 * the same schema application instead of racing each other.
 */
export function ensureSchema(): Promise<void> {
  if (!global.__schemaReady) {
    global.__schemaReady = applySchema();
  }
  return global.__schemaReady;
}
