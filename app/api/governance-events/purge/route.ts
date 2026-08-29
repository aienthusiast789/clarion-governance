import { NextRequest, NextResponse } from "next/server";
import { purgeOlderThan } from "@/lib/retention";
import { isAdminAuthorized } from "@/lib/adminAuth";

/**
 * Manually triggered retention purge — not automatic. See
 * lib/retention.ts's doc comment for why: no scheduler exists in this
 * stack, and adding one solely for this would be disproportionate new
 * infrastructure. An operator calls this directly, or points an external
 * cron (e.g. a scheduled GitHub Action, or Render's own cron job feature)
 * at it if periodic purging is actually wanted.
 */
export async function POST(req: NextRequest) {
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await req.json().catch(() => ({}));
  const days = typeof body.days === "number" ? body.days : 90;

  try {
    const result = await purgeOlderThan(days);
    return NextResponse.json({ status: "purged", retentionDays: days, ...result });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Purge failed" }, { status: 400 });
  }
}
