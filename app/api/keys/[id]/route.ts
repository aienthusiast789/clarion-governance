import { NextRequest, NextResponse } from "next/server";
import { revokeApiKey } from "@/lib/apiKeys";
import { isAdminAuthorized } from "@/lib/adminAuth";

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const revoked = await revokeApiKey(id);
  if (!revoked) {
    return NextResponse.json({ error: "Key not found or already revoked" }, { status: 404 });
  }
  return NextResponse.json({ status: "revoked" });
}
