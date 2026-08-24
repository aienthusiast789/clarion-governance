import { NextRequest, NextResponse } from "next/server";
import { syncCopilotEvents } from "@/lib/connectors/copilotConnector";
import { authenticate } from "@/lib/auth";

/**
 * Triggers a Copilot log ingestion sync. In production this would run on
 * a schedule (e.g. hourly, via a cron job or queue worker) rather than
 * on-demand — Copilot events are discovered after the fact through audit
 * logs, not pushed to you in real time.
 */
export async function POST(req: NextRequest) {
  const auth = await authenticate(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: 401 });
  }

  try {
    const result = await syncCopilotEvents(auth.clientId!);
    return NextResponse.json({ status: "synced", ...result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Sync failed" },
      { status: 500 }
    );
  }
}
