import { NextRequest, NextResponse } from "next/server";
import { getApproval } from "@/lib/approvals";
import { authenticate } from "@/lib/auth";

/**
 * The original caller polls this to learn what happened to their
 * approval_required request — their initial HTTP call already returned,
 * so this is the only way they find out. Scoped to the authenticated
 * client who owns the approval (not admin-gated like the list/decide
 * routes) — this is someone checking on their own pending action, not a
 * governance-configuration action.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ approvalId: string }> }) {
  const auth = await authenticate(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: 401 });
  }
  const { approvalId } = await params;
  const approval = await getApproval(approvalId);
  if (!approval) {
    return NextResponse.json({ error: "Approval not found" }, { status: 404 });
  }
  if (approval.clientId !== auth.clientId) {
    return NextResponse.json({ error: "Not authorized to view this approval" }, { status: 403 });
  }
  return NextResponse.json({ approval });
}
