"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/Badge";
import { ToolRecord, ToolActionClass } from "@/lib/types";
import { useAdminKey } from "@/lib/useAdminKey";
import { AdminKeyInput } from "@/components/AdminKeyInput";

const ACTION_CLASSES: ToolActionClass[] = ["READ", "WRITE", "DELETE", "SEND_EXTERNAL", "CREATE_AGENT"];

export default function ToolsPage() {
  const [tools, setTools] = useState<ToolRecord[]>([]);
  const { adminKey, setAdminKey, adminHeaders } = useAdminKey();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [toolId, setToolId] = useState("");
  const [name, setName] = useState("");
  const [allowedActions, setAllowedActions] = useState<ToolActionClass[]>(["READ"]);

  const [testAgentId, setTestAgentId] = useState("test-agent");
  const [testToolId, setTestToolId] = useState("");
  const [testActionClass, setTestActionClass] = useState<ToolActionClass>("READ");
  const [testResult, setTestResult] = useState<{ decision: string; reason: string } | null>(null);

  async function loadTools() {
    setLoading(true);
    try {
      const res = await fetch("/api/tools", { headers: adminHeaders });
      const data = await res.json();
      if (res.ok) setTools(data.tools);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadTools();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminKey]);

  function toggleAction(a: ToolActionClass) {
    setAllowedActions((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  }

  async function createTool() {
    setError(null);
    const res = await fetch("/api/tools", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...adminHeaders },
      body: JSON.stringify({ toolId, name, allowedActions }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Failed to register tool");
      return;
    }
    setToolId("");
    setName("");
    setAllowedActions(["READ"]);
    loadTools();
  }

  async function runTest() {
    const res = await fetch("/api/tool-call", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agentId: testAgentId, toolId: testToolId, actionClass: testActionClass, arguments: {} }),
    });
    const data = await res.json();
    setTestResult(data);
  }

  function decisionTone(d: string): "safe" | "risk" | "warn" {
    if (d === "ALLOW") return "safe";
    if (d === "BLOCK") return "risk";
    return "warn";
  }

  return (
    <div className="max-w-5xl mx-auto px-6 py-10">
      <h1 className="text-ink text-lg font-medium mb-1">Tool registry</h1>
      <p className="text-ink-dim text-sm mb-8 max-w-2xl">
        Every tool call is evaluated against a registered tool&apos;s allowed action classes before the calling
        agent&apos;s tool allowlist, then the shared Policy Engine. New tools default to READ-only — WRITE, DELETE,
        SEND_EXTERNAL, and CREATE_AGENT all require explicit opt-in. Source:{" "}
        <code className="font-mono text-xs bg-elevated px-1.5 py-0.5 rounded">lib/toolGovernor.ts</code>.
      </p>

      <div className="border border-warn/30 bg-warn/10 rounded-lg p-4 mb-8">
        <p className="text-warn text-sm font-medium mb-1">This page has no access control by default</p>
        <p className="text-ink-dim text-sm">Same as /settings/keys and /policies — set ADMIN_KEY before deploying anywhere real.</p>
      </div>

      <AdminKeyInput adminKey={adminKey} setAdminKey={setAdminKey} />

      <div className="border border-line rounded-lg bg-surface p-5 mb-8">
        <p className="text-ink text-sm font-medium mb-3">Register a tool</p>
        <div className="grid grid-cols-2 gap-3 mb-3">
          <input value={toolId} onChange={(e) => setToolId(e.target.value)} placeholder="tool-id (slug)" className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink font-mono" />
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Display name" className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink" />
        </div>
        <p className="text-xs font-mono text-ink-faint uppercase tracking-wide mb-2">Allowed actions</p>
        <div className="flex gap-4 mb-3">
          {ACTION_CLASSES.map((a) => (
            <label key={a} className="flex items-center gap-1.5 text-sm text-ink-dim font-mono">
              <input type="checkbox" checked={allowedActions.includes(a)} onChange={() => toggleAction(a)} />
              {a}
            </label>
          ))}
        </div>
        {error && <p className="text-risk text-xs mb-2">{error}</p>}
        <button
          onClick={createTool}
          disabled={!toolId || !name}
          className="bg-signal hover:bg-signal-dim disabled:opacity-40 text-[#1A1305] text-sm font-semibold rounded px-4 py-2 transition-colors"
        >
          Register tool
        </button>
      </div>

      <div className="border border-line rounded-lg bg-surface p-5 mb-8">
        <p className="text-ink text-sm font-medium mb-3">Test a call — actually evaluates it, real governance event recorded</p>
        <div className="grid grid-cols-3 gap-3 mb-3">
          <input value={testAgentId} onChange={(e) => setTestAgentId(e.target.value)} placeholder="agentId" className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink font-mono" />
          <input value={testToolId} onChange={(e) => setTestToolId(e.target.value)} placeholder="toolId" className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink font-mono" />
          <select value={testActionClass} onChange={(e) => setTestActionClass(e.target.value as ToolActionClass)} className="bg-elevated border border-line-strong rounded px-3 py-2 text-sm text-ink">
            {ACTION_CLASSES.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
        <button onClick={runTest} disabled={!testToolId} className="text-xs font-mono border border-line-strong text-ink-dim hover:text-ink disabled:opacity-40 rounded px-4 py-2">
          Evaluate
        </button>
        {testResult && (
          <div className="flex items-center gap-2 text-sm mt-3">
            <Badge tone={decisionTone(testResult.decision)}>{testResult.decision}</Badge>
            <span className="text-ink-dim">{testResult.reason}</span>
          </div>
        )}
      </div>

      <div className="border border-line rounded-lg bg-surface overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-ink-faint text-xs font-mono uppercase tracking-wide">
              <th className="text-left px-5 py-2 font-medium">Tool ID</th>
              <th className="text-left px-5 py-2 font-medium">Name</th>
              <th className="text-left px-5 py-2 font-medium">Allowed actions</th>
              <th className="text-left px-5 py-2 font-medium">Risk class</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={4} className="px-5 py-6 text-center text-ink-faint text-sm">Loading…</td></tr>
            ) : tools.length === 0 ? (
              <tr><td colSpan={4} className="px-5 py-6 text-center text-ink-faint text-sm">No tools registered yet.</td></tr>
            ) : (
              tools.map((t) => (
                <tr key={t.toolId} className="border-b border-line last:border-0">
                  <td className="px-5 py-2.5 text-ink font-mono text-xs">{t.toolId}</td>
                  <td className="px-5 py-2.5 text-ink-dim text-xs">{t.name}</td>
                  <td className="px-5 py-2.5 text-ink-dim font-mono text-xs">{t.allowedActions.join(", ")}</td>
                  <td className="px-5 py-2.5 text-ink-dim text-xs">{t.riskClass}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
