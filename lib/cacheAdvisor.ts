import { ModelTier } from "./types";
import { MODEL_CONFIG, CACHE_WRITE_MULTIPLIER, CACHE_READ_MULTIPLIER, estimateTokens } from "./pricing";

/**
 * Anthropic enforces a hard minimum block size for caching to take effect —
 * verified at 1,024 tokens. Sending cache_control on a smaller block isn't
 * an error, but it also does nothing: the block is never actually cached,
 * so you get no benefit and (in a naive cost model) could even be charged
 * as if a cache write happened when it didn't. This constant is the gate
 * that decides whether the pipeline sends cache_control at all.
 */
export const MIN_CACHEABLE_TOKENS = 1024;

export interface CacheEligibility {
  eligible: boolean;
  estimatedTokens: number;
  reason: string;
}

/**
 * Real eligibility check, run before every structured-prompt call. This is
 * what makes caching "automatic" rather than a manual guess: the app
 * decides for itself whether a cache_control header would do anything,
 * based on the actual size of the stable content for this request.
 */
export function evaluateCacheEligibility(systemText: string): CacheEligibility {
  const estimatedTokens = estimateTokens(systemText);
  if (estimatedTokens < MIN_CACHEABLE_TOKENS) {
    return {
      eligible: false,
      estimatedTokens,
      reason: `System block is ~${estimatedTokens} tokens, below Anthropic's ${MIN_CACHEABLE_TOKENS}-token minimum for caching. Sent uncached — expand the template's context/instructions/examples to enable caching for this category.`,
    };
  }
  return {
    eligible: true,
    estimatedTokens,
    reason: `System block is ~${estimatedTokens} tokens, above the ${MIN_CACHEABLE_TOKENS}-token minimum. Eligible for caching.`,
  };
}

/**
 * Break-even item count: how many times a stable block must be reused
 * before caching pays for itself. Because write and read prices are both
 * fixed multipliers of the base input price, this works out the same for
 * every model — verified against the source PDF's worked example (1.39,
 * i.e. break-even after 2 items) rather than assumed.
 */
export function calculateBreakevenItems(): number {
  return CACHE_WRITE_MULTIPLIER / (1 - CACHE_READ_MULTIPLIER);
}

export interface BatchProjection {
  costWithCaching: number;
  costWithoutCaching: number;
  savingsUsd: number;
  savingsPercent: number;
  breakevenItems: number;
  meetsMinimumSize: boolean;
}

/**
 * Projects cost with vs. without caching for a batch of N items sharing
 * the same stable context — the calculation from the source PDF's
 * worked example, generalized to any model tier and any batch shape.
 * Verified to reproduce that document's own numbers exactly before this
 * function was written (10k items / 200k stable tokens / Sonnet-class
 * rates -> $660.69 cached vs $6,060.00 uncached, 89.1% savings).
 */
export function projectBatchCost(params: {
  tier: ModelTier;
  stableTokens: number;
  dynamicTokensPerItem: number;
  outputTokensPerItem: number;
  itemCount: number;
}): BatchProjection {
  const { tier, stableTokens, dynamicTokensPerItem, outputTokensPerItem, itemCount } = params;
  const cfg = MODEL_CONFIG[tier];
  const N = Math.max(1, itemCount);

  const writePrice = cfg.inputPerM * CACHE_WRITE_MULTIPLIER;
  const readPrice = cfg.inputPerM * CACHE_READ_MULTIPLIER;

  const costWithCaching =
    (stableTokens / 1_000_000) * writePrice +
    ((N - 1) * stableTokens / 1_000_000) * readPrice +
    (N * dynamicTokensPerItem / 1_000_000) * cfg.inputPerM +
    (N * outputTokensPerItem / 1_000_000) * cfg.outputPerM;

  const costWithoutCaching =
    (N * (stableTokens + dynamicTokensPerItem) / 1_000_000) * cfg.inputPerM +
    (N * outputTokensPerItem / 1_000_000) * cfg.outputPerM;

  const savingsUsd = costWithoutCaching - costWithCaching;
  const round = (n: number) => Math.round(n * 100) / 100;

  return {
    costWithCaching: round(costWithCaching),
    costWithoutCaching: round(costWithoutCaching),
    savingsUsd: round(savingsUsd),
    savingsPercent: costWithoutCaching > 0 ? Math.round((savingsUsd / costWithoutCaching) * 1000) / 10 : 0,
    breakevenItems: Math.ceil(calculateBreakevenItems()),
    meetsMinimumSize: stableTokens >= MIN_CACHEABLE_TOKENS,
  };
}
