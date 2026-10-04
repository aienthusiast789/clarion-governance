import { NextRequest, NextResponse } from "next/server";
import { purgeOlderThan } from "@/lib/retention";
import { authorize } from "@/lib/access";
import { recordAudit } from "@/lib/auditLog";

/**
 * Manually triggered retention purge — not automatic. See
 * lib/retention.ts's doc comment for why: no scheduler exists in this
 * stack, and adding one solely for this would be disproportionate new
 * infrastructure. An operator calls this directly, or points an external
 * cron (e.g. a scheduled GitHub Action, or Render's own cron job feature)
 * at it if periodic purging is actually wanted.
 */
export async function POST(req: NextRequest) {
  const access = await authorize(req, "retention:purge");
  if (!access.ok) return access.response;
  const actor = access.actor;
  const body = await req.json().catch(() => ({}));
  const days = typeof body.days === "number" ? body.days : 90;

  const audit = {
    clientId: actor.clientId,
    actorType: actor.type,
    actorId: actor.label,
    actorRole: actor.role,
    action: "retention.purge",
    targetType: "governance_events",
  } as const;

  try {
    // Written BEFORE anything is deleted, so even a purge that fails halfway
    // leaves a record that someone started it. The audit log itself is never purged.
    await recordAudit({ ...audit, details: { phase: "requested", retentionDays: days } });
    const result = await purgeOlderThan(days);
    await recordAudit({ ...audit, details: { phase: "completed", retentionDays: days, ...result } });
    return NextResponse.json({ status: "purged", retentionDays: days, ...result });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Purge failed" }, { status: 400 });
  }
}
