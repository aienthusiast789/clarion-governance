import { RouterDecision, EffortLevel } from "./types";
import { MODEL_CONFIG } from "./pricing";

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
  if (words > 120) score += 2;
  else if (words > 40) score += 1;

  const codeSignals = (text.match(/```|function |class |def |import |select \*|const |=>/g) || []).length;
  if (codeSignals > 0) score += 2;

  for (const signal of HIGH_COMPLEXITY_SIGNALS) {
    if (text.includes(signal)) score += 2;
  }
  for (const signal of LOW_COMPLEXITY_SIGNALS) {
    if (text.includes(signal)) score -= 2;
  }

  const stepMarkers = (text.match(/\n\s*[-*\d]/g) || []).length;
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

  if (score <= -1) {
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
  return {
    tier: "sonnet",
    model: MODEL_CONFIG.sonnet.model,
    reason: "Moderate complexity — default balanced tier",
    score,
    effort,
    effortReason,
  };
}
