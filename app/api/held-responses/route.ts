import { NextRequest, NextResponse } from "next/server";
import { listPendingHeldResponses } from "@/lib/heldResponses";
import { isAdminAuthorized } from "@/lib/adminAuth";

export async function GET(req: NextRequest) {
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const heldResponses = await listPendingHeldResponses();
  return NextResponse.json({ heldResponses });
}
