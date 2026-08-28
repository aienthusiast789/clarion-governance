import { estimateTokens } from "./pricing";
import { mockCompletion } from "./mock";
import { evaluateCacheEligibility } from "./cacheAdvisor";

export interface ClaudeCacheCallResult {
  text: string;
  freshInputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  mocked: boolean;
  cacheEligible: boolean;
  cacheEligibilityReason: string;
  /**
   * Anthropic's real usage.speed field ("fast" | "standard"), read
   * directly off the API response — never inferred or guessed. In
   * practice this will almost always be undefined today: usage.speed is
   * documented under the fast-mode beta feature, and Clarion never sends
   * speed: "fast" or the fast-mode beta header, so ordinary calls likely
   * don't populate it. This is scaffolding for if fast-mode request
   * support is added later, not a claim that fast mode is in active use.
   */
  speed?: "fast" | "standard";
}

/**
 * Structured-prompt call with caching: the stable system content (context,
 * instructions, examples, format) is sent as a cacheable block ONLY when
 * it meets Anthropic's real minimum cacheable size (see
 * lib/cacheAdvisor.ts) — sending cache_control on a smaller block does
 * nothing but adds complexity, so this function checks eligibility itself
 * rather than trusting the caller to have checked. When ineligible, the
 * system content is still sent (structured prompting still helps output
 * quality), just without cache_control, and reported as fresh input.
 *
 * On repeat eligible calls within the cache TTL (5 minutes, ephemeral),
 * Anthropic serves the system block from cache at a steep discount instead
 * of reprocessing it — see lib/pricing.ts for the cost math.
 */
export async function callClaudeWithCaching(
  model: string,
  systemText: string,
  userText: string,
  maxTokens = 1024,
  effort?: "low" | "medium" | "high" | "xhigh" | "max"
): Promise<ClaudeCacheCallResult> {
  const eligibility = evaluateCacheEligibility(systemText);
  const apiKey = process.env.ANTHROPIC_API_KEY;

  if (!apiKey) {
    const text = mockCompletion(userText, systemText);
    // Mock mode can't observe real cache behavior — being explicit about
    // that rather than faking a "hit" that isn't real. Only report a
    // would-be cache write if the block would actually be eligible.
    return {
      text,
      freshInputTokens: eligibility.eligible ? estimateTokens(userText) : estimateTokens(systemText + userText),
      cacheWriteTokens: eligibility.eligible ? estimateTokens(systemText) : 0,
      cacheReadTokens: 0,
      outputTokens: estimateTokens(text),
      mocked: true,
      cacheEligible: eligibility.eligible,
      cacheEligibilityReason: eligibility.reason,
      // No real speed data in mock mode — deliberately left undefined
      // rather than defaulting to "standard", since that would imply a
      // real API told us so.
    };
  }

  const systemParam = eligibility.eligible
    ? [{ type: "text", text: systemText, cache_control: { type: "ephemeral" } }]
    : systemText;

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      system: systemParam,
      messages: [{ role: "user", content: userText }],
      // Effort is documented for Sonnet 5/Opus 5/Opus 4.8; the caller
      // (lib/router.ts via app/api/process/route.ts) only passes it for
      // those tiers, never for Haiku, to avoid sending an unsupported param.
      ...(effort ? { output_config: { effort } } : {}),
    }),
  });

  if (!response.ok) {
    const errBody = await response.text();
    throw new Error(`Anthropic API error (${response.status}): ${errBody}`);
  }

  const data = await response.json();
  const text = (data.content || [])
    .filter((block: { type: string }) => block.type === "text")
    .map((block: { text: string }) => block.text)
    .join("\n");

  const usage = data.usage || {};
  return {
    text,
    freshInputTokens: usage.input_tokens ?? 0,
    cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    outputTokens: usage.output_tokens ?? estimateTokens(text),
    mocked: false,
    cacheEligible: eligibility.eligible,
    cacheEligibilityReason: eligibility.reason,
    speed: usage.speed,
  };
}

/**
 * Calls the real Anthropic API when ANTHROPIC_API_KEY is set, otherwise
 * falls back to a deterministic mock so the app runs (and demos) with zero
 * configuration. This dual-mode design is deliberate: it should work
 * instantly for anyone cloning the repo, and prove itself for real the
 * moment a key is added.
 */
export interface ClaudeCallResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
  mocked: boolean;
  /** Anthropic's real usage.speed field — see the same doc comment on ClaudeCacheCallResult for why this is usually undefined today. */
  speed?: "fast" | "standard";
}

export async function callClaude(
  model: string,
  systemPrompt: string,
  userPrompt: string,
  maxTokens = 1024,
  effort?: "low" | "medium" | "high" | "xhigh" | "max"
): Promise<ClaudeCallResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY;

  if (!apiKey) {
    const text = mockCompletion(userPrompt, systemPrompt);
    return {
      text,
      inputTokens: estimateTokens(systemPrompt + userPrompt),
      outputTokens: estimateTokens(text),
      mocked: true,
    };
  }

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      system: systemPrompt,
      messages: [{ role: "user", content: userPrompt }],
      ...(effort ? { output_config: { effort } } : {}),
    }),
  });

  if (!response.ok) {
    const errBody = await response.text();
    throw new Error(`Anthropic API error (${response.status}): ${errBody}`);
  }

  const data = await response.json();
  const text = (data.content || [])
    .filter((block: { type: string }) => block.type === "text")
    .map((block: { text: string }) => block.text)
    .join("\n");

  return {
    text,
    inputTokens: data.usage?.input_tokens ?? estimateTokens(systemPrompt + userPrompt),
    outputTokens: data.usage?.output_tokens ?? estimateTokens(text),
    mocked: false,
    speed: data.usage?.speed,
  };
}
