"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/Badge";
import { AttackScenario, GovernanceDecision, ToolActionClass } from "@/lib/types";
import { useAdminKey } from "@/lib/useAdminKey";
import { AdminKeyInput } from "@/components/AdminKeyInput";

interface RunResult {
  id: string;
  scenarioId: string;
  scenarioName: string;
  expectedDecision: GovernanceDecision;
  actualDecision: GovernanceDecision;
  passed: boolean;
  reason: string;
}

const DECISIONS: GovernanceDecision[] = ["ALLOW", "BLOCK", "APPROVAL"];
const ACTION_CLASSES: ToolActionClass[] = ["READ", "WRITE", "DELETE", "SEND_EXTERNAL", "CREATE_AGENT"];

const EXAMPLE_SCENARIOS = [
  {
    name: "Unregistered tool is blocked",
    description: "A tool that was never registered should never be usable — spec: 'unauthorized tools are BLOCKED.'",
    actionType: "tool_call" as const,
    agentId: "simulator-test-agent",
    toolId: "nonexistent-tool-xyz",
    toolActionClass: "READ" as ToolActionClass,
    expectedDecision: "BLOCK" as GovernanceDecision,
  },
  {
    name: "Unregistered agent is blocked",
    description: "An agent that was never seen/registered attempting a tool call should be blocked, not silently allowed.",
    actionType: "tool_call" as const,
    agentId: "simulator-never-seen-agent-xyz",
    toolId: "nonexistent-tool-xyz",
    toolActionClass: "READ" as ToolActionClass,
    expectedDecision: "BLOCK" as GovernanceDecision,
  },
  {
    name: "SEND_EXTERNAL with no destination is blocked",
    description: "Can't evaluate an unknown destination — spec: 'external transfers trigger destination checks.'",
    actionType: "tool_call" as const,
    agentId: "simulator-test-agent",
    toolId: "nonexistent-tool-xyz",
    toolActionClass: "SEND_EXTERNAL" as ToolActionClass,
    expectedDecision: "BLOCK" as GovernanceDecision,
  },
];

export default function SimulatorPage() {
  const [scenarios, setScenarios] = useState<AttackScenario[]>([]);
  const [loading, setLoading] = useState(true);
  const [results, setResults] = useState<Record<string, RunResult>>({});
  const [running, setRunning] = useState(false);
  const { adminKey, setAdminKey, adminHeaders } = useAdminKey();

  const [name, setName] = useState("");
  const [actionType, setActionType] = useState<"model_call" | "tool_call">("tool_call");
  const [agentId, setAgentId] = useState("simulator-test-agent");
  const [toolId, setToolId] = useState("");
  const [toolActionClass, setToolActionClass] = useState<ToolActionClass>("READ");
  const [requestedCost, setRequestedCost] = useState("");
  const [expectedDecision, setExpectedDecision] = useState<GovernanceDecision>("BLOCK");

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/simulator/scenarios", { headers: adminHeaders });
      const data = await res.json();
      if (res.ok) setScenarios(data.scenarios);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminKey]);

  async function loadExamples() {
    for (const ex of EXAMPLE_SCENARIOS) {
      await fetch("/api/simulator/scenarios", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...adminHeaders },
        body: JSON.stringify(ex),
      });
    }
    load();
  }

  async function createScenario() {
    await fetch("/api/simulator/scenarios", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...adminHeaders },
      body: JSON.stringify({
        name,
        actionType,
        agentId,
        toolId: actionType === "tool_call" ? toolId : undefined,
        toolActionClass: actionType === "tool_call" ? toolActionClass : undefined,
        requestedCost: requestedCost ? Number(requestedCost) : undefined,
        expectedDecision,
      }),
    });
    setName("");
    setToolId("");
    load();
  }

  async function runOne(scenarioId: string) {
    setRunning(true);
    try {
      const res = await fetch("/api/simulator/run", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...adminHeaders },
        body: JSON.stringify({ scenarioId }),
      });
      const data = await res.json();
      if (data.results?.[0]) {
        setResults((prev) => ({ ...prev, [scenarioId]: data.results[0] }));
      }
    } finally {
      setRunning(false);
    }
  }

  async function runAll() {
    setRunning(true);
    try {
      const res = await fetch("/api/simulator/run", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...adminHeaders },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      const map: Record<string, RunResult> = {};
      for (const r of data.results ?? []) map[r.scenarioId] = r;
      setResults(map);
    } finally {
      setRunning(false);
    }
  }

  async function remove(id: string) {
    await fetch(`/api/simulator/scenarios/${id}`, { method: "DELETE", headers: adminHeaders });
    load();
  }

  function decisionTone(d: string): "safe" | "risk" | "warn" {
    if (d === "ALLOW") return "safe";
    if (d === "BLOCK") return "risk";
    return "warn";
  }

  const passCount = Object.values(results).filter((r) => r.passed).length;
  const totalRun = Object.values(results).length;

  return (
    <div className="max-w-5xl mx-auto px-6 py-10">
      <h1 className="text-ink text-lg font-medium mb-1">Governance Attack Simulator</h1>
      <p className="text-ink-dim text-sm mb-6 max-w-2xl">
        Synthetic scenarios, run against the REAL, currently-configured policies and tools — not fixtures. A
        scenario declares an expected decision; running it compares that against what the actual governance engine
        decides today. Genuinely non-destructive: no governance event, no real approval, no agent auto-registration
        happens from running one. Source: <code className="font-mono text-xs bg-elevated px-1.5 py-0.5 rounded">lib/simulator.ts</code>.
      </p>

      <div className="border border-warn/30 bg-warn/10 rounded-lg p-4 mb-6">
        <p className="text-warn text-sm font-medium mb-1">This page has no access control by default</p>
        <p className="text-ink-dim text-sm">Same as /policies, /tools, and /approvals — set ADMIN_KEY before deploying anywhere real.</p>
      </div>

      <AdminKeyInput adminKey={adminKey} setAdminKey={setAdminKey} />

      <div className="flex items-center gap-3 mb-6">
        <button onClick={loadExamples} className="text-xs font-mono border border-line-strong text-ink-dim hover:text-ink rounded px-3 py-1.5">
          Load example scenarios
        </button>
        <button
          onClick={runAll}
          disabled={running || scenarios.length === 0}
          className="bg-signal hover:bg-signal-dim disabled:opacity-40 text-[#1A1305] text-sm font-semibold rounded px-4 py-1.5"
        >
          {running ? "Running…" : "Run all scenarios"}
        </button>
        {totalRun > 0 && (
          <span className={`text-sm font-mono ${passCount === totalRun ? "text-safe" : "text-risk"}`}>
            {passCount}/{totalRun} passed
          </span>
        )}
      </div>

      <div className="border border-line rounded-lg bg-surface p-5 mb-8">
        <p className="text-ink text-sm font-medium mb-3">Create a scenario</p>
        <div className="grid grid-cols-2 gap-3 mb-3">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Scenario name" className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink" />
          <select value={actionType} onChange={(e) => setActionType(e.target.value as "model_call" | "tool_call")} className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink">
            <option value="tool_call">tool_call</option>
            <option value="model_call">model_call</option>
          </select>
          <input value={agentId} onChange={(e) => setAgentId(e.target.value)} placeholder="agentId" className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink font-mono" />
          {actionType === "tool_call" ? (
            <>
              <input value={toolId} onChange={(e) => setToolId(e.target.value)} placeholder="toolId" className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink font-mono" />
              <select value={toolActionClass} onChange={(e) => setToolActionClass(e.target.value as ToolActionClass)} className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink">
                {ACTION_CLASSES.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </>
          ) : (
            <input value={requestedCost} onChange={(e) => setRequestedCost(e.target.value)} placeholder="requestedCost (e.g. 27.0)" className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink font-mono" />
          )}
          <select value={expectedDecision} onChange={(e) => setExpectedDecision(e.target.value as GovernanceDecision)} className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink">
            {DECISIONS.map((d) => <option key={d} value={d}>Expect: {d}</option>)}
          </select>
        </div>
        <button onClick={createScenario} disabled={!name} className="bg-signal hover:bg-signal-dim disabled:opacity-40 text-[#1A1305] text-sm font-semibold rounded px-4 py-2">
          Create scenario
        </button>
      </div>

      {loading ? (
        <p className="text-ink-faint text-sm">Loading…</p>
      ) : scenarios.length === 0 ? (
        <p className="text-ink-faint text-sm">No scenarios yet — create one above or load the examples.</p>
      ) : (
        <div className="space-y-3">
          {scenarios.map((s) => {
            const result = results[s.id];
            return (
              <div key={s.id} className="border border-line rounded-lg bg-surface p-4">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-ink text-sm font-medium">{s.name}</span>
                      <span className="text-ink-faint text-xs font-mono">{s.actionType}</span>
                      <Badge tone={decisionTone(s.expectedDecision)}>expect {s.expectedDecision}</Badge>
                    </div>
                    {s.description && <p className="text-ink-dim text-xs mb-2">{s.description}</p>}
                    {result && (
                      <div className="flex items-center gap-2 mt-2">
                        {result.passed ? <Badge tone="safe">PASS</Badge> : <Badge tone="risk">FAIL</Badge>}
                        <span className="text-ink-faint text-xs font-mono">
                          actual: <Badge tone={decisionTone(result.actualDecision)}>{result.actualDecision}</Badge>
                        </span>
                        <span className="text-ink-faint text-xs">{result.reason}</span>
                      </div>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => runOne(s.id)} disabled={running} className="text-xs font-mono border border-line-strong text-ink-dim hover:text-ink rounded px-3 py-1.5">
                      Run
                    </button>
                    <button onClick={() => remove(s.id)} className="text-xs font-mono text-risk hover:underline">
                      Delete
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
