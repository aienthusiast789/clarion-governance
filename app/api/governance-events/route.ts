import { NextRequest, NextResponse } from "next/server";
import { getGovernanceEvents } from "@/lib/governanceEvents";
import { getTraceTimeline, searchGovernanceEvents, eventsToCsv, hideRecordContent, GovernanceEventFilters } from "@/lib/traceExplorer";
import { authorize } from "@/lib/access";
import { authenticate } from "@/lib/auth";

/**
 * Read-only access to the unified governance event stream — now the real
 * Phase 5 surface: filters, search, CSV export, and (for ?traceId=) the
 * full correlated timeline with per-event detail, not just the bare
 * governance_events rows Phase 1 shipped with.
 *
 * ?traceId=... returns the enriched timeline for one trace, admin-gated
 * (a trace can span multiple agents). Prompt, question and reply text is
 * shown to a viewer with raw-content access (admin key, or a signed-in role
 * with governance:read_raw) and hidden from everyone else, who still get
 * the timeline of decisions.
 * Everything else (the filtered list, search, export) stays scoped to
 * the authenticated client's own events, same boundary as /api/events.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const traceId = searchParams.get("traceId");

  if (traceId) {
    const isAuthorized = (await authorize(req, "governance:read_raw")).ok;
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

  // The list carries whole actions and findings, so it needs the same rule as a single trace.
  const canReadRaw = (await authorize(req, "governance:read_raw")).ok;
  return NextResponse.json({ events: canReadRaw ? events : events.map((e) => hideRecordContent(e)) });
}
