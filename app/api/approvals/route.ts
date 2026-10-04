import { NextRequest, NextResponse } from "next/server";
import { listPendingApprovals } from "@/lib/approvals";
import { authorize } from "@/lib/access";

export async function GET(req: NextRequest) {
  const access = await authorize(req, "approvals:read");
  if (!access.ok) return access.response;
  // A logged-in user only sees their own organization's approvals.
  // The legacy admin key (no organization) sees all.
  const approvals = await listPendingApprovals(access.actor.clientId ?? undefined);
  return NextResponse.json({ approvals });
}
