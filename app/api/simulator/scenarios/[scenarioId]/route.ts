import { NextRequest, NextResponse } from "next/server";
import { deleteScenario } from "@/lib/simulator";
import { authorize } from "@/lib/access";

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ scenarioId: string }> }) {
  const access = await authorize(req, "simulator:use");
  if (!access.ok) return access.response;
  const { scenarioId } = await params;
  const deleted = await deleteScenario(scenarioId);
  if (!deleted) {
    return NextResponse.json({ error: "Scenario not found" }, { status: 404 });
  }
  return NextResponse.json({ status: "deleted" });
}
