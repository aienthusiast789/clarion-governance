import { ModelTier } from "./types";
import pricingConfig from "./pricingConfig.json";

/**
 * Rates live in pricingConfig.json, not as literals here — this file only
 * does calculation. Anthropic doesn't publish a pricing API, so there's
 * nothing to fetch live and no reason to put a network call in this
 * cost-calculation hot path. Instead, pricingConfig.json is a checked-in
 * snapshot with a `lastVerified` date, refreshed out-of-band (manually, or
 * via a scheduled Claude Cowork task pointed at this file — see
 * docs/DOCUMENTATION.md). The running app always reads the local file:
 * instant, no external dependency, no silent parsing failures.
 */
export const MODEL_CONFIG: Record<
  ModelTier,
  { model: string; label: string; inputPerM: number; outputPerM: number; contextWindow: number }
> = pricingConfig.rates as Record<
  ModelTier,
  { model: string; label: string; inputPerM: number; outputPerM: number; contextWindow: number }
>;

export const PRICING_LAST_VERIFIED = pricingConfig.lastVerified;
export const PRICING_SOURCE = pricingConfig.source;
export const CACHE_WRITE_MULTIPLIER = pricingConfig.cache.write5mMultiplier;
export const CACHE_READ_MULTIPLIER = pricingConfig.cache.readMultiplier;
export const SESSION_RUNTIME_PER_HOUR = pricingConfig.sessionRuntime.perHourUsd;

/**
 * Cost for Claude Managed Agents session runtime. The input here —
 * activeSeconds — must be Anthropic's own reported number
 * (session.usage.active_seconds from the real Sessions API), not a value
 * computed by timing requests locally. Clarion has no concept of a
 * session's running/idle state on its own; that distinction only exists
 * inside Anthropic's session tracking, so this function trusts the caller
 * to have sourced the number correctly rather than trying to derive it.
 */
export function calculateSessionRuntimeCost(activeSeconds: number): number {
  const cost = (activeSeconds / 3600) * SESSION_RUNTIME_PER_HOUR;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

export function calculateCost(tier: ModelTier, inputTokens: number, outputTokens: number): number {
  const cfg = MODEL_CONFIG[tier];
  const inputCost = (inputTokens / 1_000_000) * cfg.inputPerM;
  const outputCost = (outputTokens / 1_000_000) * cfg.outputPerM;
  return Math.round((inputCost + outputCost) * 1_000_000) / 1_000_000;
}

export interface CacheCostBreakdown {
  freshInputCost: number;
  cacheWriteCost: number;
  cacheReadCost: number;
  outputCost: number;
  totalCost: number;
  /** What this call would have cost with no caching at all, for comparison. */
  costWithoutCaching: number;
  savingsUsd: number;
}

/**
 * Cost calculation for a cached call: freshInputTokens is anything not
 * covered by the cache (e.g. none, if the whole system block was cached),
 * cacheWriteTokens is tokens written to cache on a miss (charged at a
 * premium), cacheReadTokens is tokens served from cache on a hit (charged
 * at a steep discount). See pricingConfig.json for the multipliers.
 */
export function calculateCostWithCache(
  tier: ModelTier,
  freshInputTokens: number,
  cacheWriteTokens: number,
  cacheReadTokens: number,
  outputTokens: number
): CacheCostBreakdown {
  const cfg = MODEL_CONFIG[tier];
  const freshInputCost = (freshInputTokens / 1_000_000) * cfg.inputPerM;
  const cacheWriteCost = (cacheWriteTokens / 1_000_000) * cfg.inputPerM * CACHE_WRITE_MULTIPLIER;
  const cacheReadCost = (cacheReadTokens / 1_000_000) * cfg.inputPerM * CACHE_READ_MULTIPLIER;
  const outputCost = (outputTokens / 1_000_000) * cfg.outputPerM;
  const totalCost = freshInputCost + cacheWriteCost + cacheReadCost + outputCost;

  // What it would have cost if every input token (write + read + fresh) had been billed at the normal, uncached rate.
  const allInputTokens = freshInputTokens + cacheWriteTokens + cacheReadTokens;
  const costWithoutCaching = (allInputTokens / 1_000_000) * cfg.inputPerM + outputCost;

  const round = (n: number) => Math.round(n * 1_000_000) / 1_000_000;
  return {
    freshInputCost: round(freshInputCost),
    cacheWriteCost: round(cacheWriteCost),
    cacheReadCost: round(cacheReadCost),
    outputCost: round(outputCost),
    totalCost: round(totalCost),
    costWithoutCaching: round(costWithoutCaching),
    savingsUsd: round(costWithoutCaching - totalCost),
  };
}

/**
 * Rough token estimate for mock mode / fallback, where no real API usage
 * object is available. ~4 characters per token is the standard approximation.
 */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}
