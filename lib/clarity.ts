import { ClarityResult } from "./types";
import { callClaude } from "./claude";
import { MODEL_CONFIG } from "./pricing";

const VAGUE_REFERENTS = [
  "fix this",
  "fix it",
  "make it better",
  "improve it",
  "update it",
  "do this",
  "make this better",
  "help with this",
];

/**
 * Hybrid ambiguity detection: a free heuristic pass handles the obvious
 * cases (too short / vague pronoun references / clearly specific), and
 * only borderline requests spend a real API call on an LLM judge. This
 * keeps the clarity stage cheap at volume while staying accurate on the
 * cases that actually matter.
 */
export async function checkClarity(prompt: string): Promise<ClarityResult> {
  const trimmed = prompt.trim();
  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
  const lower = trimmed.toLowerCase();

  // Obvious case: too short to act on safely
  if (wordCount <= 3) {
    return {
      ambiguous: true,
      question: "Could you give a bit more detail on what you'd like done? A one to three word request doesn't give enough context to act safely.",
      reason: "Heuristic: request under 4 words",
    };
  }

  // Obvious case: vague pronoun reference with no prior context in this request
  if (VAGUE_REFERENTS.some((phrase) => lower.includes(phrase)) && wordCount < 12) {
    return {
      ambiguous: true,
      question: "What specifically should be changed, and in which file or document? \"This\"/\"it\" doesn't point to anything I can act on yet.",
      reason: "Heuristic: vague referent with insufficient context",
    };
  }

  // Obvious case: long, specific requests are very likely fine — skip the LLM call entirely
  if (wordCount >= 15 && !lower.includes("?")) {
    return { ambiguous: false, reason: "Heuristic: sufficiently long and specific, skipped LLM judge" };
  }

  // Borderline: ask a cheap model to judge
  const systemPrompt = `You judge whether a user request to an AI agent is too ambiguous to act on safely and correctly. Respond with ONLY a JSON object, no other text: {"ambiguous": boolean, "question": string or null, "reason": string}. Only mark ambiguous if a reasonable person genuinely couldn't tell what output is wanted (missing subject, missing scope, contradictory instructions). Do not mark ambiguous just because the request is short or informal.`;

  try {
    const result = await callClaude(MODEL_CONFIG.haiku.model, systemPrompt, trimmed, 200);
    const parsed = JSON.parse(result.text.trim());
    return {
      ambiguous: Boolean(parsed.ambiguous),
      question: parsed.question || undefined,
      reason: parsed.reason || "LLM judge",
    };
  } catch {
    // If the judge call fails or returns malformed JSON, fail open rather than blocking the pipeline
    return { ambiguous: false, reason: "LLM judge unavailable — failed open" };
  }
}
