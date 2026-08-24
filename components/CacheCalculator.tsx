"use client";

import { useState } from "react";
import { projectBatchCost } from "@/lib/cacheAdvisor";
import { MODEL_CONFIG } from "@/lib/pricing";
import { ModelTier } from "@/lib/types";
import { Badge } from "./Badge";

export function CacheCalculator() {
  const [tier, setTier] = useState<ModelTier>("sonnet");
  const [stableTokens, setStableTokens] = useState(200000);
  const [dynamicTokens, setDynamicTokens] = useState(500);
  const [outputTokens, setOutputTokens] = useState(300);
  const [itemCount, setItemCount] = useState(10000);

  const projection = projectBatchCost({
    tier,
    stableTokens,
    dynamicTokensPerItem: dynamicTokens,
    outputTokensPerItem: outputTokens,
    itemCount,
  });

  return (
    <div className="border border-line rounded-lg bg-surface p-5">
      <p className="text-ink text-sm font-medium mb-1">Batch cache savings calculator</p>
      <p className="text-ink-dim text-xs mb-4">
        Same formula used to project cost in the pipeline, verified against a known worked example before use — see{" "}
        <code className="font-mono">lib/cacheAdvisor.ts</code>.
      </p>

      <div className="grid grid-cols-2 gap-3 mb-4">
        <Field label="Model tier">
          <select
            value={tier}
            onChange={(e) => setTier(e.target.value as ModelTier)}
            className="w-full bg-elevated border border-line-strong rounded px-2 py-1.5 text-sm text-ink"
          >
            {Object.entries(MODEL_CONFIG).map(([key, cfg]) => (
              <option key={key} value={key}>
                {cfg.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Items in batch">
          <NumberInput value={itemCount} onChange={setItemCount} />
        </Field>
        <Field label="Stable (cached) tokens">
          <NumberInput value={stableTokens} onChange={setStableTokens} />
        </Field>
        <Field label="Dynamic tokens / item">
          <NumberInput value={dynamicTokens} onChange={setDynamicTokens} />
        </Field>
        <Field label="Output tokens / item">
          <NumberInput value={outputTokens} onChange={setOutputTokens} />
        </Field>
      </div>

      {!projection.meetsMinimumSize && (
        <div className="border border-warn/30 bg-warn/10 rounded px-3 py-2 mb-3">
          <p className="text-warn text-xs">
            Stable block is under 1,024 tokens — Anthropic won&apos;t cache it. This projection assumes caching
            works; in reality this batch would run entirely uncached at the &quot;without caching&quot; cost below.
          </p>
        </div>
      )}

      <div className="grid grid-cols-3 gap-3">
        <Stat label="With caching" value={`$${projection.costWithCaching.toLocaleString()}`} />
        <Stat label="Without caching" value={`$${projection.costWithoutCaching.toLocaleString()}`} />
        <Stat
          label="Savings"
          value={`${projection.savingsPercent}%`}
          accent
          sublabel={`$${projection.savingsUsd.toLocaleString()}`}
        />
      </div>

      <p className="text-ink-faint text-xs mt-3">
        Break-even at {projection.breakevenItems} items — worth using caching for any batch reusing the same
        stable content at least that many times.{" "}
        {itemCount >= projection.breakevenItems ? (
          <Badge tone="safe">This batch clears break-even</Badge>
        ) : (
          <Badge tone="warn">Below break-even</Badge>
        )}
      </p>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-mono text-ink-faint uppercase tracking-wide mb-1">{label}</label>
      {children}
    </div>
  );
}

function NumberInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <input
      type="number"
      min={0}
      value={value}
      onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))}
      className="w-full bg-elevated border border-line-strong rounded px-2 py-1.5 text-sm text-ink font-mono"
    />
  );
}

function Stat({
  label,
  value,
  sublabel,
  accent,
}: {
  label: string;
  value: string;
  sublabel?: string;
  accent?: boolean;
}) {
  return (
    <div className="bg-elevated border border-line-strong rounded px-3 py-2">
      <p className="font-mono text-[10px] text-ink-faint uppercase tracking-wide">{label}</p>
      <p className={`font-mono text-lg ${accent ? "text-safe" : "text-ink"}`}>{value}</p>
      {sublabel && <p className="text-ink-faint text-xs font-mono">{sublabel}</p>}
    </div>
  );
}
