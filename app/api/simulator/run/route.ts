import { NextRequest, NextResponse } from "next/server";
import { getScenario, runScenario, runAllScenarios, getRunHistory } from "@/lib/simulator";
import { authorize } from "@/lib/access";
import { authenticate } from "@/lib/auth";

/**
 * Runs scenarios against the real, currently-configured policies and
 * tools. Genuinely non-destructive — see lib/simulator.ts's doc comment
 * for exactly why (read-only agent/tool lookups, no governance event, no
 * real approval). A run result IS recorded (attack_scenario_runs), since
 * that's the regression-test history the simulator's value depends on —
 * but nothing in the REAL governance/audit trail (governance_events,
 * approvals) is touched by running a scenario.
 */
export async function POST(req: NextRequest) {
  const access = await authorize(req, "simulator:use");
  if (!access.ok) return access.response;
  const auth = await authenticate(req);
  const clientId = auth.ok ? auth.clientId! : "demo-client";

  const body = await req.json().catch(() => ({}));

  if (body.scenarioId) {
    const scenario = await getScenario(body.scenarioId);
    if (!scenario) {
      return NextResponse.json({ error: "Scenario not found" }, { status: 404 });
    }
    const result = await runScenario(scenario, clientId);
    return NextResponse.json({ results: [result] });
  }

  const results = await runAllScenarios(clientId);
  return NextResponse.json({ results });
}

export async function GET(req: NextRequest) {
  const access = await authorize(req, "simulator:use");
  if (!access.ok) return access.response;
  const { searchParams } = new URL(req.url);
  const scenarioId = searchParams.get("scenarioId") ?? undefined;
  const history = await getRunHistory(scenarioId);
  return NextResponse.json({ history });
}
