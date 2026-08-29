import { NextRequest, NextResponse } from "next/server";
import { listPendingApprovals } from "@/lib/approvals";
import { isAdminAuthorized } from "@/lib/adminAuth";

export async function GET(req: NextRequest) {
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const approvals = await listPendingApprovals();
  return NextResponse.json({ approvals });
}
