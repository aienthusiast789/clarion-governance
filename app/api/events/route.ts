import { NextRequest, NextResponse } from "next/server";
import { getEvents, getStats } from "@/lib/db";
import { authenticate } from "@/lib/auth";

/**
 * This dashboard-facing endpoint is intentionally admin-scope by default
 * (no key required, shows every client's events) so the in-app Dashboard
 * keeps working out of the box. If a client calls it WITH an API key, the
 * response is scoped to just that client's data — useful if you ever
 * expose a "your usage" view to clients directly rather than only an
 * internal admin view.
 */
export async function GET(req: NextRequest) {
  const provided = req.headers.get("x-api-key");
  const clientId = provided ? (await authenticate(req)).clientId : undefined;

  const events = await getEvents(clientId);
  const stats = await getStats(clientId);
  return NextResponse.json({ events, stats });
}
