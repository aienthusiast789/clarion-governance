import { ACTION_PRICING, PLATFORM_LABELS, Platform, CREDIT_UNIT_USD, CREDIT_MARKUP_MULTIPLIER } from "@/lib/actionPricing";
import { MODEL_CONFIG, PRICING_LAST_VERIFIED, PRICING_SOURCE } from "@/lib/pricing";
import { Badge, tierTone } from "@/components/Badge";
import { CacheCalculator } from "@/components/CacheCalculator";

const PLATFORM_ORDER: Platform[] = ["copilot", "claude_code", "cowork", "claude_chat"];

export default function PricingReference() {
  return (
    <div className="max-w-6xl mx-auto px-6 py-10">
      <h1 className="text-ink text-lg font-medium mb-1">Action pricing reference</h1>
      <p className="text-ink-dim text-sm mb-2 max-w-2xl">
        Common actions across Copilot, Claude Code, Cowork, and Claude.ai chat, priced from real per-model
        token rates and routed the way <code className="font-mono text-xs bg-elevated px-1.5 py-0.5 rounded">lib/router.ts</code> would
        actually route them.
      </p>
      <p className="text-ink-faint text-xs mb-8 font-mono">
        1 credit = ${CREDIT_UNIT_USD.toFixed(2)} · {CREDIT_MARKUP_MULTIPLIER}x markup over raw model cost
      </p>
      <div className="inline-flex items-center gap-2 border border-line rounded-lg bg-surface px-3 py-2 mb-8 text-xs">
        <Badge tone="safe">Rates verified {PRICING_LAST_VERIFIED}</Badge>
        <a href={PRICING_SOURCE} target="_blank" rel="noopener noreferrer" className="text-ink-dim hover:text-ink underline">
          source
        </a>
        <span className="text-ink-faint">— no live pricing API exists; refreshed out-of-band, not fetched at runtime</span>
      </div>

      <div className="mb-10">
        <CacheCalculator />
      </div>

      {PLATFORM_ORDER.map((platform) => {
        const rows = ACTION_PRICING.filter((a) => a.platform === platform);
        const totalCredits = rows.reduce((s, r) => s + r.credits, 0);
        return (
          <div key={platform} className="mb-8">
            <div className="flex items-baseline justify-between mb-3">
              <h2 className="text-ink text-sm font-medium font-mono">{PLATFORM_LABELS[platform]}</h2>
              <span className="text-ink-faint text-xs font-mono">{rows.length} actions</span>
            </div>
            <div className="border border-line rounded-lg bg-surface overflow-hidden">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-ink-faint text-xs font-mono uppercase tracking-wide">
                    <th className="text-left px-5 py-2 font-medium">Action</th>
                    <th className="text-left px-5 py-2 font-medium">Model</th>
                    <th className="text-left px-5 py-2 font-medium">Tokens (in/out)</th>
                    <th className="text-left px-5 py-2 font-medium">Raw cost</th>
                    <th className="text-left px-5 py-2 font-medium">Credits</th>
                    <th className="text-left px-5 py-2 font-medium">Price</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} className="border-b border-line last:border-0 align-top">
                      <td className="px-5 py-2.5">
                        <p className="text-ink text-sm">{row.action}</p>
                        <p className="text-ink-faint text-xs mt-0.5">{row.notes}</p>
                      </td>
                      <td className="px-5 py-2.5">
                        <Badge tone={tierTone(row.model)}>{MODEL_CONFIG[row.model].label}</Badge>
                      </td>
                      <td className="px-5 py-2.5 text-ink-dim text-xs font-mono">
                        {row.tokensIn.toLocaleString()} / {row.tokensOut.toLocaleString()}
                      </td>
                      <td className="px-5 py-2.5 text-ink-dim text-xs font-mono">${row.rawCostUsd.toFixed(4)}</td>
                      <td className="px-5 py-2.5 text-signal text-sm font-mono">{row.credits}</td>
                      <td className="px-5 py-2.5 text-ink text-sm font-mono">${row.chargedUsd.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-ink-faint text-xs mt-1.5 font-mono">
              {totalCredits} credits total across {rows.length} listed {PLATFORM_LABELS[platform]} actions
            </p>
          </div>
        );
      })}
    </div>
  );
}
