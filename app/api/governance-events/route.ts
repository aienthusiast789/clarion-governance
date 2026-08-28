import { NextRequest, NextResponse } from "next/server";
import { getGovernanceEvents, getGovernanceEventsByTrace } from "@/lib/governanceEvents";
import { isAdminAuthorized } from "@/lib/adminAuth";
import { authenticate } from "@/lib/auth";

/**
 * Read-only access to the unified governance event stream. This is a
 * minimal Phase 1 seam — enough to actually query and verify what Phase 1
 * is recording — not the full Trace Explorer (filters, search, export,
 * retention, sensitive-data access control) the spec describes, which is
 * explicitly Phase 5's job. Building that now would be scope creep into a
 * later phase before its own foundation (a settled event shape, real
 * decision data from the Policy Engine) exists.
 *
 * Scoped to the authenticated client's own events by default (via
 * lib/auth.ts, same as /api/events). ?traceId=... additionally requires
 * admin auth, since a trace can span multiple agents/events and this MVP
 * doesn't yet have per-trace access control — see the spec's own
 * "sensitive traces are restricted to authorized users" requirement,
 * which Phase 5 should implement properly rather than this route
 * approximating it.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const traceId = searchParams.get("traceId");

  if (traceId) {
    if (!isAdminAuthorized(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const events = await getGovernanceEventsByTrace(traceId);
    return NextResponse.json({ events });
  }

  const auth = await authenticate(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: 401 });
  }
  const events = await getGovernanceEvents(auth.clientId!);
  return NextResponse.json({ events });
}
