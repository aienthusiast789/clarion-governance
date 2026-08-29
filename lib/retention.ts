import { getPool, ensureSchema } from "./pgClient";

/**
 * Retention is manually triggered, not automatic — there's no job
 * scheduler in this Next.js + Postgres stack, and adding one solely for
 * a periodic sweep would be exactly the kind of new infrastructure this
 * MVP doesn't otherwise need. An operator (or an external cron hitting
 * this function's API route) decides when to purge.
 *
 * This is also the ONE place allowed to delete from governance_events,
 * despite the append-only trigger added in Phase 5's schema — it works
 * by deliberately disabling that trigger for the duration of this one
 * controlled operation, inside a transaction, then re-enabling it. Every
 * other code path in this project has no way to delete a governance
 * event; this function is the sole, explicit, audited exception, not a
 * loophole normal application code can reach.
 */
export async function purgeOlderThan(days: number): Promise<{ deletedEvents: number; deletedClarityBlocks: number; deletedBlockedSpawns: number }> {
  if (days < 1) {
    throw new Error("Retention window must be at least 1 day — refusing to purge everything by accident.");
  }
  await ensureSchema();
  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await client.query("ALTER TABLE governance_events DISABLE TRIGGER governance_events_append_only");

    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    const eventsResult = await client.query("DELETE FROM governance_events WHERE timestamp < $1", [cutoff]);
    const clarityResult = await client.query("DELETE FROM clarity_blocks WHERE timestamp < $1", [cutoff]);
    const spawnsResult = await client.query("DELETE FROM blocked_spawns WHERE timestamp < $1", [cutoff]);

    await client.query("ALTER TABLE governance_events ENABLE TRIGGER governance_events_append_only");
    await client.query("COMMIT");

    return {
      deletedEvents: eventsResult.rowCount ?? 0,
      deletedClarityBlocks: clarityResult.rowCount ?? 0,
      deletedBlockedSpawns: spawnsResult.rowCount ?? 0,
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
