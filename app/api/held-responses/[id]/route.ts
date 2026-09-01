import { NextRequest, NextResponse } from "next/server";
import { getHeldResponse } from "@/lib/heldResponses";
import { authenticate } from "@/lib/auth";

/**
 * Same shape as GET /api/approvals/{id}: the original caller's HTTP
 * request already returned "response_held_for_review" — this is how they
 * find out what happened next. Scoped to the owning client, not
 * admin-gated, since this is someone checking on their own held request.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticate(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: 401 });
  }
  const { id } = await params;
  const held = await getHeldResponse(id);
  if (!held) {
    return NextResponse.json({ error: "Held response not found" }, { status: 404 });
  }
  if (held.clientId !== auth.clientId) {
    return NextResponse.json({ error: "Not authorized to view this held response" }, { status: 403 });
  }
  // Only include the actual response text once it's been released — a
  // pending or rejected held response should not leak its content to a
  // polling caller before a human has actually decided.
  const safeHeld = held.status === "released" ? held : { ...held, responseText: null };
  return NextResponse.json({ heldResponse: safeHeld });
}
