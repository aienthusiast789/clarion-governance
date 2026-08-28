import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { PreflightRequest, PreflightDecision } from "@/lib/types";
import { checkClarity } from "@/lib/clarity";
import { optimizePrompt } from "@/lib/optimizer";
import { routeRequest } from "@/lib/router";
import { scanForSensitiveData } from "@/lib/dlp";
import { authenticate } from "@/lib/auth";

/**
 * Pattern B, step 1 — pre-flight check. The client keeps making their own
 * model calls with their own API key; they just ask this endpoint first:
 * "is this request clear, which model tier should I use, and does the
 * prompt contain anything sensitive?" No model call happens here, so no
 * inference cost is incurred by this service — only by the client's own
 * call afterward, which they then report via /api/report.
 *
 * This is the integration pattern security-conscious clients actually
 * want: their AI traffic never leaves their own infrastructure, but they
 * still get governance decisions from a shared, auditable source.
 */
export async function POST(req: NextRequest) {
  const auth = await authenticate(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: 401 });
  }

  const body = (await req.json()) as PreflightRequest;
  if (!body.prompt || !body.prompt.trim()) {
    return NextResponse.json({ error: "prompt is required" }, { status: 400 });
  }

  const promptFlags = scanForSensitiveData(body.prompt, "prompt");

  const clarity = body.skipClarity
    ? { ambiguous: false, reason: "Clarification already provided by caller" }
    : await checkClarity(body.prompt, body.referenceContent);

  if (clarity.ambiguous) {
    const decision: PreflightDecision = { status: "clarification_needed", clarity, promptFlags };
    return NextResponse.json(decision);
  }

  const { optimized } = optimizePrompt(body.prompt);
  const router = routeRequest(optimized);

  const decision: PreflightDecision = {
    status: "proceed",
    clarity,
    optimizedPrompt: optimized,
    router,
    promptFlags,
    // The client should send this exact token back in their /api/report
    // call so the two requests can be linked in the audit trail.
    requestToken: randomUUID(),
  };
  return NextResponse.json(decision);
}
