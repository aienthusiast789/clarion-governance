import { NextResponse } from "next/server";
import { countPendingApprovals } from "@/lib/approvals";

/**
 * Deliberately not admin-gated, unlike /api/approvals (the full list).
 * A bare count doesn't expose who requested what or why — the same
 * proportional visibility already given to every other dashboard stat.
 * This exists specifically to close a real gap: without it, nothing
 * signals a pending approval exists unless someone remembers to check
 * /approvals themselves.
 */
export async function GET() {
  const count = await countPendingApprovals();
  return NextResponse.json({ count });
}
