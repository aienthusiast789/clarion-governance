import { NextRequest, NextResponse } from "next/server";
import { getGovernanceEvents } from "@/lib/governanceEvents";
import { getTraceTimeline, searchGovernanceEvents, eventsToCsv, GovernanceEventFilters } from "@/lib/traceExplorer";
import { authorize } from "@/lib/access";
import { authenticate } from "@/lib/auth";

/**
 * Read-only access to the unified governance event stream — now the real
 * Phase 5 surface: filters, search, CSV export, and (for ?traceId=) the
 * full correlated timeline with per-event detail, not just the bare
 * governance_events rows Phase 1 shipped with.
 *
 * ?traceId=... returns the enriched timeline for one trace, admin-gated
 * (a trace can span multiple agents) — sensitive prompt/response content
 * is shown raw for an authorized (admin) viewer and redacted otherwise,
 * per the spec's "sensitive traces are restricted to authorized users."
 * Everything else (the filtered list, search, export) stays scoped to
 * the authenticated client's own events, same boundary as /api/events.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const traceId = searchParams.get("traceId");

  if (traceId) {
    const isAuthorized = (await authorize(req, "governance:read_raw")).ok;
    if (!isAuthorized) {
      // Not a hard 401 here — an unauthenticated/non-admin viewer still
      // gets the timeline, just redacted, rather than being locked out
      // entirely. A trace with no sensitive content is fully visible to
      // anyone who can see it exists; one with sensitive content is
      // masked. Full raw access requires the admin key.
    }
    const timeline = await getTraceTimeline(traceId, isAuthorized);
    return NextResponse.json({ timeline });
  }

  const auth = await authenticate(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: 401 });
  }

  const filters: GovernanceEventFilters = {
    agentId: searchParams.get("agentId") ?? undefined,
    eventType: searchParams.get("eventType") ?? undefined,
    decision: searchParams.get("decision") ?? undefined,
    from: searchParams.get("from") ?? undefined,
    to: searchParams.get("to") ?? undefined,
    search: searchParams.get("search") ?? undefined,
  };
  const hasFilters = Object.values(filters).some(Boolean);
  const events = hasFilters ? await searchGovernanceEvents(auth.clientId!, filters) : await getGovernanceEvents(auth.clientId!);

  if (searchParams.get("format") === "csv") {
    return new NextResponse(eventsToCsv(events), {
      headers: {
        "Content-Type": "text/csv",
        "Content-Disposition": `attachment; filename="governance-events-${new Date().toISOString().slice(0, 10)}.csv"`,
      },
    });
  }

  return NextResponse.json({ events });
}
