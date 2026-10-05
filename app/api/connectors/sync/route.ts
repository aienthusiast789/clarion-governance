import { NextRequest, NextResponse } from "next/server";
import { authorize } from "@/lib/access";
import { recordAudit } from "@/lib/auditLog";
import { isAiToolId } from "@/lib/connectors/catalog";
import { ADAPTERS, listAdapters, syncAllSources, syncSource } from "@/lib/connectors/registry";

export async function GET(req: NextRequest) {
  const access = await authorize(req, "assets:read");
  if (!access.ok) return access.response;
  return NextResponse.json({ adapters: listAdapters() });
}

/**
 * Pull the latest records from one connected source (body {tool}) or all of
 * them. In production this runs on a schedule; the button exists so the
 * ingestion can be shown live.
 */
export async function POST(req: NextRequest) {
  const access = await authorize(req, "connectors:sync");
  if (!access.ok) return access.response;
  const { actor } = access;
  if (!actor.clientId) return NextResponse.json({ error: "Sign in as an organization user." }, { status: 400 });

  const body = await req.json().catch(() => ({}));
  try {
    let results;
    if (body?.tool) {
      const tool: unknown = body.tool;
      if (!isAiToolId(tool) || !ADAPTERS[tool]) return NextResponse.json({ error: "Unknown source" }, { status: 400 });
      results = [await syncSource(tool, actor.clientId)];
    } else {
      results = await syncAllSources(actor.clientId);
    }
    await recordAudit({
      clientId: actor.clientId, actorType: actor.type, actorId: actor.label, actorRole: actor.role,
      action: "connector.sync", targetType: "connector", targetId: body?.tool ?? "all",
      details: { results },
    });
    return NextResponse.json({ results });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Sync failed" }, { status: 500 });
  }
}
