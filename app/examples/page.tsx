import { PROMPT_EXAMPLES } from "@/lib/promptExamples";
import { PLATFORM_LABELS } from "@/lib/actionPricing";
import { Badge } from "@/components/Badge";

const TAG_REFERENCE = [
  { tag: "<context>", note: "Stable background about the domain or use case" },
  { tag: "<instructions>", note: "Numbered steps for the task, inside the tag" },
  { tag: "<examples>", note: "Few-shot examples — reusable, good caching candidate" },
  { tag: "<input>", note: "Per-request variable content — never cached, goes in the user message only" },
  { tag: "<format>", note: "Explicit output structure constraints" },
  { tag: "<thinking>", note: "Scratch space for reasoning before the final answer" },
  { tag: "<answer>", note: "Final answer only, isolated from the reasoning above it" },
];

export default function PromptExamplesPage() {
  return (
    <div className="max-w-6xl mx-auto px-6 py-10">
      <h1 className="text-ink text-lg font-medium mb-1">Good vs. bad prompts</h1>
      <p className="text-ink-dim text-sm mb-8 max-w-2xl">
        What the clarity stage is actually catching — and the questions it should ask instead of guessing.
        Source data lives in <code className="font-mono text-xs bg-elevated px-1.5 py-0.5 rounded">lib/promptExamples.ts</code>.
      </p>

      <div className="border border-line rounded-lg bg-surface p-5 mb-10">
        <p className="text-ink text-sm font-medium mb-1">XML-tag reference</p>
        <p className="text-ink-dim text-xs mb-4">
          Anthropic's recommended pattern for structuring complex prompts. This is a static reference for writing
          your own prompts by hand — the app doesn't auto-apply this to every request; see a few examples below
          rewritten this way.
        </p>
        <div className="grid grid-cols-2 gap-x-6 gap-y-2">
          {TAG_REFERENCE.map((t) => (
            <div key={t.tag} className="flex gap-2 text-sm">
              <code className="font-mono text-signal shrink-0">{t.tag}</code>
              <span className="text-ink-dim text-xs pt-0.5">{t.note}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-6">
        {PROMPT_EXAMPLES.map((ex) => (
          <div key={ex.id} className="border border-line rounded-lg bg-surface overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3 border-b border-line">
              <p className="text-ink text-sm font-medium">{ex.scenario}</p>
              <Badge>{PLATFORM_LABELS[ex.platform]}</Badge>
            </div>

            <div className="grid grid-cols-2 divide-x divide-line">
              <div className="p-5">
                <p className="font-mono text-xs text-risk uppercase tracking-widest mb-2">Bad prompt</p>
                <p className="font-mono text-sm text-ink bg-risk/5 border border-risk/20 rounded px-3 py-2 mb-3">
                  &ldquo;{ex.badPrompt}&rdquo;
                </p>
                <ul className="space-y-1">
                  {ex.badIssues.map((issue, i) => (
                    <li key={i} className="text-ink-dim text-xs flex gap-1.5">
                      <span className="text-risk shrink-0">—</span>
                      {issue}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="p-5">
                <p className="font-mono text-xs text-safe uppercase tracking-widest mb-2">Good prompt</p>
                <p className="font-mono text-sm text-ink bg-safe/5 border border-safe/20 rounded px-3 py-2 mb-3">
                  &ldquo;{ex.goodPrompt}&rdquo;
                </p>
                <ul className="space-y-1">
                  {ex.goodStrengths.map((s, i) => (
                    <li key={i} className="text-ink-dim text-xs flex gap-1.5">
                      <span className="text-safe shrink-0">—</span>
                      {s}
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {ex.xmlTagged && (
              <div className="px-5 py-4 bg-elevated border-t border-line">
                <p className="font-mono text-xs text-signal uppercase tracking-widest mb-2">
                  Written with XML tags
                </p>
                <pre className="font-mono text-xs text-ink-dim whitespace-pre-wrap leading-relaxed">{ex.xmlTagged}</pre>
              </div>
            )}

            <div className="px-5 py-4 bg-elevated border-t border-line">
              <p className="font-mono text-xs text-signal uppercase tracking-widest mb-2">
                What the clarity stage should ask
              </p>
              <ul className="space-y-1.5">
                {ex.clarifyingQuestions.map((q, i) => (
                  <li key={i} className="text-ink-dim text-sm flex gap-2">
                    <span className="text-signal font-mono text-xs shrink-0 pt-0.5">{i + 1}.</span>
                    {q}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
