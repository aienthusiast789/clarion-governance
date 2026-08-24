"use client";

import { useState } from "react";
import { Badge } from "@/components/Badge";

function CodeBlock({ children }: { children: string }) {
  return (
    <pre className="bg-elevated border border-line-strong rounded px-4 py-3 text-xs font-mono text-ink overflow-x-auto leading-relaxed">
      {children}
    </pre>
  );
}

export default function IntegrationsPage() {
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<string | null>(null);

  async function runCopilotSync() {
    setSyncing(true);
    setSyncResult(null);
    try {
      const res = await fetch("/api/connectors/copilot", { method: "POST" });
      const data = await res.json();
      if (data.error) {
        setSyncResult(`Error: ${data.error}`);
      } else {
        setSyncResult(
          `Synced ${data.ingested} events (${data.flaggedCount} flagged)${data.usedMockData ? " — mock data" : ""}. Check the dashboard.`
        );
      }
    } catch (e) {
      setSyncResult(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="max-w-4xl mx-auto px-6 py-10">
      <h1 className="text-ink text-lg font-medium mb-1">Integration patterns</h1>
      <p className="text-ink-dim text-sm mb-10 max-w-2xl">
        Four ways a client integrates this platform, depending on their agent stack and security requirements.
      </p>

      {/* Pattern A */}
      <section className="mb-10">
        <div className="flex items-center gap-2 mb-2">
          <h2 className="text-ink text-sm font-medium">Pattern A — gateway</h2>
          <Badge tone="safe">Implemented</Badge>
        </div>
        <p className="text-ink-dim text-sm mb-3">
          Simplest integration: swap the URL the agent calls. We run the full pipeline and return the finished
          answer.
        </p>
        <CodeBlock>{`fetch("https://your-domain.com/api/process", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "x-api-key": "key_abc123",   // issued per client
  },
  body: JSON.stringify({
    agentId: "support-bot",
    source: "custom_agent",
    prompt: "Rewrite this email to sound more professional...",
  }),
});`}</CodeBlock>
      </section>

      {/* Pattern B */}
      <section className="mb-10">
        <div className="flex items-center gap-2 mb-2">
          <h2 className="text-ink text-sm font-medium">Pattern B — pre-flight check</h2>
          <Badge tone="safe">Implemented</Badge>
        </div>
        <p className="text-ink-dim text-sm mb-3">
          The client's model traffic never leaves their own infrastructure. Step 1: ask whether to proceed and
          which model to use. Step 2: after making their own call, report back what happened for logging.
        </p>
        <CodeBlock>{`// Step 1 — before calling the model yourself
const check = await fetch("/api/check", {
  method: "POST",
  headers: { "Content-Type": "application/json", "x-api-key": "key_abc123" },
  body: JSON.stringify({ agentId: "support-bot", prompt: userPrompt }),
}).then(r => r.json());

if (check.status === "clarification_needed") {
  // show check.clarity.question to the user, stop here
} else {
  // check.router.model tells you which model to call (haiku/sonnet/opus)
  // check.optimizedPrompt is the cleaned-up prompt to send

  const response = await callYourOwnModel(check.router.model, check.optimizedPrompt);

  // Step 2 — report back for logging, cost, and DLP scanning
  await fetch("/api/report", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": "key_abc123" },
    body: JSON.stringify({
      requestToken: check.requestToken,
      agentId: "support-bot",
      model: check.router.model,
      tier: check.router.tier,
      prompt: check.optimizedPrompt,
      response: response.text,
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    }),
  });
}`}</CodeBlock>
      </section>

      {/* MCP */}
      <section className="mb-10">
        <div className="flex items-center gap-2 mb-2">
          <h2 className="text-ink text-sm font-medium">MCP server</h2>
          <Badge tone="safe">Implemented</Badge>
        </div>
        <p className="text-ink-dim text-sm mb-3">
          For MCP-native agents (Claude Desktop, Claude Code, Cursor). The agent calls governance logic as tools
          directly, over stdio — no HTTP, no API key, trust boundary is the local machine. Run it with{" "}
          <code className="font-mono text-xs bg-elevated px-1.5 py-0.5 rounded">npm run mcp</code>, or point an
          MCP client at it:
        </p>
        <CodeBlock>{`{
  "mcpServers": {
    "agent-governance": {
      "command": "npx",
      "args": ["tsx", "mcp/server.ts"],
      "cwd": "/path/to/llm-governance-mvp"
    }
  }
}`}</CodeBlock>
        <p className="text-ink-faint text-xs mt-2">
          Exposes four tools: <code className="font-mono">check_clarity</code>,{" "}
          <code className="font-mono">route_model</code>, <code className="font-mono">scan_sensitive_data</code>,{" "}
          <code className="font-mono">log_usage</code>. See <code className="font-mono">mcp/server.ts</code>.
        </p>
      </section>

      {/* Copilot */}
      <section className="mb-10">
        <div className="flex items-center gap-2 mb-2">
          <h2 className="text-ink text-sm font-medium">Copilot connector</h2>
          <Badge tone="warn">Mock data by default</Badge>
        </div>
        <p className="text-ink-dim text-sm mb-3">
          Microsoft controls Copilot&apos;s inference pipeline directly — it can&apos;t be proxied. This connector
          ingests interaction logs after the fact (via Microsoft Graph / Purview Audit in production) and
          normalizes them into the same event store as the other three patterns. Runs on mock data until you
          provide real tenant credentials — see{" "}
          <code className="font-mono text-xs bg-elevated px-1.5 py-0.5 rounded">lib/connectors/copilotConnector.ts</code>.
        </p>
        <button
          onClick={runCopilotSync}
          disabled={syncing}
          className="bg-signal hover:bg-signal-dim disabled:opacity-40 text-[#1A1305] text-sm font-medium rounded px-4 py-2 transition-colors"
        >
          {syncing ? "Syncing…" : "Run a mock Copilot sync"}
        </button>
        {syncResult && <p className="text-ink-dim text-sm mt-3">{syncResult}</p>}
      </section>

      <section className="border border-line rounded-lg bg-surface p-5">
        <p className="text-ink text-sm font-medium mb-2">Which pattern should a given client use?</p>
        <ul className="text-ink-dim text-sm space-y-1.5">
          <li>
            <span className="text-ink">Fastest to integrate, no security concerns:</span> Pattern A (gateway)
          </li>
          <li>
            <span className="text-ink">Regulated industry, can&apos;t route AI traffic externally:</span> Pattern B
            (pre-flight check)
          </li>
          <li>
            <span className="text-ink">Already building on Claude Desktop / Claude Code / Cursor:</span> MCP
            server
          </li>
          <li>
            <span className="text-ink">Using Microsoft 365 Copilot:</span> Copilot connector (log ingestion,
            not real-time)
          </li>
        </ul>
      </section>
    </div>
  );
}
