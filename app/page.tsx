import Link from "next/link";

const STAGES = [
  { name: "Ingest", detail: "Agent proxy, MCP, Copilot connector" },
  { name: "Clarity", detail: "Hybrid heuristic + LLM judge" },
  { name: "Route", detail: "Haiku / Sonnet / Opus by complexity" },
  { name: "Call", detail: "Real or mocked completion" },
  { name: "Cost", detail: "Per-request token + $ tracking" },
  { name: "DLP", detail: "PII / secrets scan, prompt + response" },
];

export default function Home() {
  return (
    <div className="max-w-6xl mx-auto px-6 py-16">
      <div className="max-w-2xl">
        <p className="font-mono text-xs text-signal uppercase tracking-widest mb-4">
          Clarion — the product behind the pitch (portfolio build)
        </p>
        <h1 className="font-display text-4xl text-ink leading-tight mb-4" style={{ fontWeight: 800 }}>
          Governs every model call, agent action, and subagent spawn — before it happens, not after.
        </h1>
        <p className="text-ink-dim text-lg leading-relaxed mb-8">
          Every request an agent makes passes through six stages: it's checked for ambiguity, routed to the
          cheapest model that can handle it, and scanned for sensitive data — with full token and cost
          attribution logged along the way. This is the real, running implementation — not the marketing page.
        </p>
        <div className="flex gap-3">
          <Link
            href="/playground"
            className="bg-signal hover:bg-signal-dim text-[#1A1305] text-sm font-semibold rounded px-5 py-2.5 transition-colors"
          >
            Open live console
          </Link>
          <Link
            href="/dashboard"
            className="border border-line-strong hover:border-ink-dim text-ink text-sm font-medium rounded px-5 py-2.5 transition-colors"
          >
            View command center
          </Link>
        </div>
      </div>

      <div className="mt-16 border border-line rounded-lg bg-surface p-6 overflow-x-auto">
        <p className="font-mono text-xs text-ink-faint uppercase tracking-widest mb-5">Pipeline</p>
        <div className="flex items-stretch gap-0 min-w-[900px]">
          {STAGES.map((stage, i) => (
            <div key={stage.name} className="flex items-stretch flex-1">
              <div className="flex-1 border border-line-strong rounded-md bg-elevated px-4 py-3">
                <p className="font-mono text-xs text-ink-faint mb-1">{String(i + 1).padStart(2, "0")}</p>
                <p className="text-ink text-sm font-medium mb-1">{stage.name}</p>
                <p className="text-ink-dim text-xs leading-snug">{stage.detail}</p>
              </div>
              {i < STAGES.length - 1 && (
                <div className="flex items-center px-2">
                  <div className="w-6 h-px bg-line-strong" />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="mt-6 grid grid-cols-3 gap-4 text-sm">
        <div className="border border-line rounded-lg bg-surface p-4">
          <p className="text-ink-dim">
            No API key needed to try it — requests run on deterministic mock completions. Add{" "}
            <code className="font-mono text-xs bg-elevated px-1.5 py-0.5 rounded">ANTHROPIC_API_KEY</code> to{" "}
            <code className="font-mono text-xs bg-elevated px-1.5 py-0.5 rounded">.env.local</code> for real
            calls.
          </p>
        </div>
        <div className="border border-line rounded-lg bg-surface p-4">
          <p className="text-ink-dim">
            Routing and DLP are rule-based and fully explainable — every decision logs its reasoning, no black
            box.
          </p>
        </div>
        <div className="border border-line rounded-lg bg-surface p-4">
          <p className="text-ink-dim">
            Events persist to a local JSON store for this MVP — swap <code className="font-mono text-xs">lib/db.ts</code>{" "}
            for Postgres in production.
          </p>
        </div>
      </div>
    </div>
  );
}
