import { NextResponse } from "next/server";
import { countPendingHeldResponses } from "@/lib/heldResponses";

/** Same proportional-visibility reasoning as /api/approvals/count: a bare count isn't the sensitive part. */
export async function GET() {
  const count = await countPendingHeldResponses();
  return NextResponse.json({ count });
}
