import { PipelineEvent } from "@/lib/types";
import { Badge, tierTone } from "./Badge";
import { FLAG_LABELS } from "@/lib/dlp";
import { ACTION_LABELS } from "@/lib/actionSafety";
import { MODEL_CONFIG } from "@/lib/pricing";

function effortTone(effort: string): "safe" | "info" | "warn" | "risk" {
  if (effort === "low") return "safe";
  if (effort === "medium") return "info";
  if (effort === "high") return "info";
  if (effort === "xhigh") return "warn";
  return "risk"; // max
}

export function PipelineTrace({ event }: { event: PipelineEvent }) {
  return (
    <div className="border border-line rounded-lg bg-surface divide-y divide-line">
      {event.subagent && (
        <TraceRow
          step="00"
          title="Subagent tree"
          status={<Badge tone="info">depth {event.subagent.depth}</Badge>}
        >
          <p className="text-ink-dim text-sm font-mono">
            root {event.subagent.rootRequestId.slice(0, 8)}… · tree spend ${event.subagent.treeSpendSoFarUsd.toFixed(4)} /
            ${event.subagent.policy.maxTreeBudgetUsd.toFixed(2)} cap · depth cap {event.subagent.policy.maxDepth} · concurrency cap{" "}
            {event.subagent.policy.maxConcurrent}
          </p>
        </TraceRow>
      )}

      <TraceRow
        step="01"
        title="Clarity check"
        status={event.clarity.ambiguous ? <Badge tone="warn">Ambiguous</Badge> : <Badge tone="safe">Clear</Badge>}
      >
        <p className="text-ink-dim text-sm">{event.clarity.reason}</p>
      </TraceRow>

      {event.referenceContentPreview ? (
        <TraceRow
          step="02"
          title="Reference content"
          status={<Badge tone="info">Attached</Badge>}
        >
          <div className="space-y-2 text-sm">
            <div>
              <span className="font-mono text-[11px] uppercase tracking-wide text-signal">system (cached if eligible)</span>
              <p className="text-ink-dim text-xs mt-0.5 whitespace-pre-wrap">{event.referenceContentPreview}</p>
            </div>
            <div>
              <span className="font-mono text-[11px] uppercase tracking-wide text-warn">&lt;input&gt; (never cached)</span>
              <p className="text-ink-dim text-xs mt-0.5 whitespace-pre-wrap">{event.originalPrompt}</p>
            </div>
          </div>
        </TraceRow>
      ) : (
        <TraceRow step="02" title="Prompt optimizer" status={<Badge tone="info">Applied</Badge>}>
          <p className="text-ink-dim text-sm font-mono leading-relaxed">{event.optimizedPrompt}</p>
        </TraceRow>
      )}

      <TraceRow
        step="03"
        title="Model router"
        status={
          <div className="flex items-center gap-1.5">
            <Badge tone={tierTone(event.router.tier)}>{MODEL_CONFIG[event.router.tier].label}</Badge>
            <Badge tone={effortTone(event.router.effort)}>effort: {event.router.effort}</Badge>
          </div>
        }
      >
        <p className="text-ink-dim text-sm">
          {event.router.reason} <span className="font-mono text-ink-faint">(score {event.router.score})</span>
        </p>
        <p className="text-ink-dim text-xs mt-1">{event.router.effortReason}</p>
      </TraceRow>

      <TraceRow
        step="04"
        title="Model call"
        status={event.mocked ? <Badge tone="warn">Mocked</Badge> : <Badge tone="safe">Live</Badge>}
      >
        <p className="text-ink-dim text-sm whitespace-pre-wrap">{event.response}</p>
      </TraceRow>

      <TraceRow
        step="05"
        title="Token & cost"
        status={<span className="font-mono text-signal text-sm">${event.costUsd.toFixed(6)}</span>}
      >
        <p className="text-ink-dim text-sm font-mono">
          {event.inputTokens.toLocaleString()} in / {event.outputTokens.toLocaleString()} out ·{" "}
          {event.latencyMs}ms
        </p>
      </TraceRow>

      {event.cache && (
        <TraceRow
          step="05b"
          title="Prompt cache"
          status={
            !event.cache.eligible ? (
              <Badge tone="warn">Not eligible</Badge>
            ) : event.cache.simulated ? (
              <Badge tone="warn">Simulated (mock mode)</Badge>
            ) : event.cache.cacheReadTokens > 0 ? (
              <Badge tone="safe">Hit — saved ${event.cache.savingsUsd.toFixed(6)}</Badge>
            ) : (
              <Badge tone="info">Miss (first call, wrote cache)</Badge>
            )
          }
        >
          <p className="text-ink-dim text-sm">{event.cache.eligibilityReason}</p>
          {event.cache.eligible && (
            <p className="text-ink-dim text-sm font-mono mt-1">
              {event.cache.cacheWriteTokens.toLocaleString()} written /{" "}
              {event.cache.cacheReadTokens.toLocaleString()} read from cache /{" "}
              {event.cache.freshInputTokens.toLocaleString()} fresh
            </p>
          )}
          {event.cache.eligible && event.cache.simulated && (
            <p className="text-ink-faint text-xs mt-1">
              Mock mode can&apos;t observe real cache hits — add ANTHROPIC_API_KEY to see actual cache behavior.
            </p>
          )}
        </TraceRow>
      )}

      <TraceRow
        step="06"
        title="Sensitive data scan"
        status={
          event.flags.length > 0 ? (
            <Badge tone="risk">{event.flags.length} flagged</Badge>
          ) : (
            <Badge tone="safe">Clean</Badge>
          )
        }
      >
        {event.flags.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {event.flags.map((f, i) => (
              <Badge key={i} tone="risk">
                {FLAG_LABELS[f.category]} ×{f.count} ({f.location})
              </Badge>
            ))}
          </div>
        ) : (
          <p className="text-ink-dim text-sm">No PII, secrets, or credentials detected in prompt or response.</p>
        )}
      </TraceRow>

      <TraceRow
        step="07"
        title="Action safety scan"
        status={
          event.actionFlags.length > 0 ? (
            <Badge tone="risk">{event.actionFlags.length} flagged</Badge>
          ) : (
            <Badge tone="safe">No risky actions</Badge>
          )
        }
      >
        {event.actionFlags.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {event.actionFlags.map((f, i) => (
              <Badge key={i} tone="risk">
                {ACTION_LABELS[f.category]}: <code className="ml-1">{f.matchedText}</code>
              </Badge>
            ))}
          </div>
        ) : (
          <p className="text-ink-dim text-sm">No destructive or irreversible actions (deletions, force-pushes, drops) detected.</p>
        )}
      </TraceRow>
    </div>
  );
}

function TraceRow({
  step,
  title,
  status,
  children,
}: {
  step: string;
  title: string;
  status: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="p-4 flex gap-4">
      <span className="font-mono text-xs text-ink-faint pt-0.5 w-6 shrink-0">{step}</span>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <p className="text-ink text-sm font-medium">{title}</p>
          {status}
        </div>
        {children}
      </div>
    </div>
  );
}
