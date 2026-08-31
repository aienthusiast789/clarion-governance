import { RouterDecision, EffortLevel } from "./types";
import { MODEL_CONFIG, estimateTokens } from "./pricing";

/**
 * Heuristic complexity router. This is intentionally rule-based rather than
 * an extra LLM call, so routing is fast, free, and transparent — the
 * decision is fully explainable, which matters for an audit trail.
 *
 * Picks two things, not one: a model tier (Haiku/Sonnet/Opus) AND an effort
 * level (low/medium/high/xhigh/max). Anthropic's own guidance treats effort
 * as a second, often more impactful cost lever than model choice alone —
 * "use low and medium liberally as your primary control for token cost."
 * A cheap request doesn't always need a cheaper model; it often just needs
 * lower effort on the same model.
 *
 * In a production version this scoring would be backed by a small trained
 * classifier and/or evaluation data. The heuristic here is a legible
 * starting point.
 *
 * One targeted refinement beyond the original heuristic: a prompt that's
 * long mainly because it's bulk, repetitive list-like data (not genuinely
 * dense reasoning) doesn't get the usual length-based score bump — see
 * scoreComplexity's "looksLikeBulkData" check. Full rationale and a
 * worked example are in docs/DOCUMENTATION.md Section 6.
 */

const HIGH_COMPLEXITY_SIGNALS = [
  "architect",
  "refactor",
  "debug",
  "algorithm",
  "database schema",
  "security",
  "vulnerability",
  "multi-step",
  "reasoning",
  "prove",
  "root cause",
  "migrate",
  "compare and contrast",
  "strategy",
  "design a system",
];

const LOW_COMPLEXITY_SIGNALS = [
  "rewrite",
  "shorten",
  "summarize",
  "fix typo",
  "translate",
  "reformat",
  "email",
  "tone",
  "capitalize",
  "spellcheck",
  "list",
  "yes or no",
];

function scoreComplexity(text: string): number {
  let score = 0;

  const words = text.split(/\s+/).filter(Boolean).length;
  const codeSignals = (text.match(/```|function |class |def |import |select \*|const |=>/g) || []).length;
  const highSignalCount = HIGH_COMPLEXITY_SIGNALS.filter((signal) => text.includes(signal)).length;
  const stepMarkers = (text.match(/\n\s*[-*\d]/g) || []).length;

  /**
   * "Large workload isn't automatically complex" — a prompt that's long
   * mainly because it's a big volume of repetitive, list-like data (many
   * numbered/bulleted line items — e.g. "capitalize each of these 200
   * names") shouldn't get the same length-based score bump as a prompt
   * that's long because it's genuinely dense reasoning. Detected as a
   * high step-marker count with no accompanying code or high-complexity
   * signal — the same signals already computed above, not new detection
   * machinery. When that's true, the length bonus is capped rather than
   * removed entirely, since a very long prompt is still somewhat more
   * demanding than a short one even if it's not more complex — this only
   * stops sheer bulk from single-handedly reaching the same score a
   * genuinely complex prompt would.
   */
  const looksLikeBulkData = stepMarkers > 15 && codeSignals === 0 && highSignalCount === 0;

  if (words > 120) score += looksLikeBulkData ? 0 : 2;
  else if (words > 40) score += 1;

  if (codeSignals > 0) score += 2;
  score += highSignalCount * 2;

  for (const signal of LOW_COMPLEXITY_SIGNALS) {
    if (text.includes(signal)) score -= 2;
  }

  if (stepMarkers > 2) score += 1;

  return score;
}

/**
 * Effort mapping, banded off the same complexity score used for tier
 * selection. Bands follow Anthropic's own guidance: low is for short,
 * latency-sensitive, non-intelligence-sensitive tasks; xhigh/max are
 * reserved for demanding coding/agentic work, not the default.
 */
function pickEffort(score: number): { effort: EffortLevel; reason: string } {
  if (score <= -1) return { effort: "low", reason: "Short, low-complexity request — reserve effort for demanding tasks" };
  if (score <= 1) return { effort: "medium", reason: "Cost-sensitive default — reduces token usage while trading off some intelligence" };
  if (score <= 3) return { effort: "high", reason: "Moderate complexity — balances token usage and intelligence" };
  if (score <= 5) return { effort: "xhigh", reason: "High complexity signals — best setting for demanding coding/agentic work" };
  return { effort: "max", reason: "Very high complexity score — intelligence-critical, accept higher token spend" };
}

export function routeRequest(prompt: string): RouterDecision {
  const text = prompt.toLowerCase();
  const score = scoreComplexity(text);
  const { effort, reason: effortReason } = pickEffort(score);

  /**
   * A real, previously-uncaught gap: this router scored requests purely
   * on reasoning complexity and never checked whether the prompt actually
   * FITS inside the tier it was about to pick. Haiku 4.5 has a 200K token
   * context window; Sonnet 5 and Opus 4.8 both have 1M (see
   * pricingConfig.json's contextWindowSource). A request could score as
   * "simple" — no complexity keywords — while genuinely containing more
   * text than Haiku can accept at all, and the real API call would fail
   * outright on a context-window violation that had nothing to do with
   * how hard the task was. This check runs before the complexity-based
   * tier decision below, not instead of it.
   */
  const estimatedInputTokens = estimateTokens(prompt);
  const exceedsHaikuContext = estimatedInputTokens > MODEL_CONFIG.haiku.contextWindow;

  if (score <= -1 && !exceedsHaikuContext) {
    return {
      tier: "haiku",
      model: MODEL_CONFIG.haiku.model,
      reason: "Short, low-complexity request (rewrite/summarize/format pattern detected)",
      score,
      effort,
      effortReason,
    };
  }
  if (score >= 4) {
    return {
      tier: "opus",
      model: MODEL_CONFIG.opus.model,
      reason: "High-complexity signals detected (code, architecture, multi-step reasoning)",
      score,
      effort,
      effortReason,
    };
  }
  if (score <= -1 && exceedsHaikuContext) {
    return {
      tier: "sonnet",
      model: MODEL_CONFIG.sonnet.model,
      reason: `Complexity signals suggested Haiku, but the request (~${estimatedInputTokens.toLocaleString()} estimated tokens) exceeds Haiku's ${MODEL_CONFIG.haiku.contextWindow.toLocaleString()}-token context window — routed to Sonnet instead so the request can actually be processed`,
      score,
      effort,
      effortReason,
    };
  }
  return {
    tier: "sonnet",
    model: MODEL_CONFIG.sonnet.model,
    reason: "Moderate complexity — default balanced tier",
    score,
    effort,
    effortReason,
  };
}
