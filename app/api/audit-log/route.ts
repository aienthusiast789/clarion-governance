import { NextRequest, NextResponse } from "next/server";
import { authorize } from "@/lib/access";
import { listAudit, verifyAuditChain, type AuditEntry } from "@/lib/auditLog";

function csvCell(value: unknown): string {
  const s = value === null || value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function toCsv(entries: AuditEntry[]): string {
  const header = ["seq", "timestamp", "actor", "role", "action", "target_type", "target_id", "details", "hash"];
  const rows = entries.map((e) =>
    [e.seq, e.ts, e.actorId, e.actorRole, e.action, e.targetType, e.targetId, e.details, e.hash].map(csvCell).join(",")
  );
  return [header.join(","), ...rows].join("\n");
}

/**
 * The admin audit log: who changed governance itself. Readable by admins and
 * auditors. ?verify=1 recomputes the whole hash chain and reports whether
 * anything was edited, removed or reordered. ?format=csv downloads the
 * entries as evidence.
 */
export async function GET(req: NextRequest) {
  const access = await authorize(req, "audit:read");
  if (!access.ok) return access.response;

  const { searchParams } = new URL(req.url);
  const limit = Number(searchParams.get("limit")) || 200;
  const entries = await listAudit({ limit, clientId: access.actor.clientId });

  if (searchParams.get("format") === "csv") {
    return new NextResponse(toCsv(entries), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="clarion-audit-log.csv"',
      },
    });
  }

  const verification = searchParams.get("verify") === "1" ? await verifyAuditChain() : undefined;
  return NextResponse.json({ entries, verification });
}
