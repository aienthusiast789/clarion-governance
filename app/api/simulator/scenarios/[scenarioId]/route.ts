import { NextRequest, NextResponse } from "next/server";
import { deleteScenario } from "@/lib/simulator";
import { isAdminAuthorized } from "@/lib/adminAuth";

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ scenarioId: string }> }) {
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { scenarioId } = await params;
  const deleted = await deleteScenario(scenarioId);
  if (!deleted) {
    return NextResponse.json({ error: "Scenario not found" }, { status: 404 });
  }
  return NextResponse.json({ status: "deleted" });
}
