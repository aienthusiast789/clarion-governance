import { NextRequest, NextResponse } from "next/server";
import { authorize, demoMode } from "@/lib/access";
import { resetDemo } from "@/lib/demo";

/** Re-seeds all demo data. Admin only, and only while DEMO_MODE=true. */
export async function POST(req: NextRequest) {
  if (!demoMode()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const access = await authorize(req, "demo:reset");
  if (!access.ok) return access.response;
  await resetDemo({ label: access.actor.label, role: access.actor.role });
  return NextResponse.json({ ok: true });
}
