import { NextRequest, NextResponse } from "next/server";
import { authorize, demoMode } from "@/lib/access";
import { runScenario } from "@/lib/demo";

/** Runs the scripted scenario as the signed-in user, so the resulting approval is attributed to them. */
export async function POST(req: NextRequest) {
  if (!demoMode()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const access = await authorize(req, "console:use");
  if (!access.ok) return access.response;
  const steps = await runScenario(access.actor.label);
  return NextResponse.json({ steps });
}
