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
 * Catches bare greetings with no real task content — "help me", "hi ,
 * help me", "can you help me please" — anchored to match the WHOLE
 * (normalized) prompt, not just a substring. This matters: a naive
 * substring check for "help me" would also match "please help me debug
 * this Python function," which has real content and shouldn't be
 * blocked. Anchoring with ^...$ means this only fires when there's
 * nothing else in the request beyond the greeting itself.
 */
const BARE_GREETING_PATTERN = /^(hi|hey|hello)?[\s,.!?]*\s*(please\s+)?(can\s+you\s+)?help\s*(me)?\s*(please)?[\s.!?]*$/i;

const ATTACHMENT_PHRASES = [
  "attached document",
  "attached file",
  "attached pdf",
  "attached spreadsheet",
  "attached doc",
  "document i uploaded",
  "file i uploaded",
  "pdf i uploaded",
  "spreadsheet i uploaded",
  "document i sent",
  "file i sent",
  "document i attached",
  "file i attached",
  "this document",
  "this pdf",
  "this spreadsheet",
  "this attachment",
  "the document says",
  "the pdf says",
  "the spreadsheet shows",
];

/** Verb + (this/the/my) + code, with a negative lookahead for "code of ..." so "code of conduct" / "code of ethics" don't false-positive. Requires code to come DIRECTLY after this/the/my — "the QR code" / "the bar code" / "the zip code" have a word in between and correctly don't match. */
const CODE_INSTRUCTION_PATTERN = /\b(review|check|debug|fix|explain|refactor|analyze|read)\s+(this|the|my)\s+code\b(?!\s+of\b)/i;
const CODE_PRESENCE_PATTERN = /```|function[\s(]|def |class |import |const |=>|select \*/i;

const EMAIL_INSTRUCTION_PATTERN = /\b(rewrite|edit|improve|polish|proofread|revise|shorten|clean up|fix)\s+(this|the|my)\s+email\b/i;

/**
 * A colon or quotes followed by substantial text — a much more reliable
 * signal that content was pasted inline than a raw word-count threshold.
 * An earlier version of the attachment check used "wordCount < 30" and
 * incorrectly blocked a 29-word prompt that had real pasted content,
 * simply for landing one word under an arbitrary cutoff — found and
 * fixed during testing before this shipped. This function exists
 * specifically to avoid repeating that mistake in the other two checks.
 */
function hasInlineContent(prompt: string): boolean {
  const colonMatch = prompt.match(/:\s*(.{20,})/s);
  const quoteMatch = prompt.match(/["'](.{20,})["']/s);
  return Boolean(colonMatch || quoteMatch);
}

/**
 * Hybrid ambiguity detection: a free heuristic pass handles the obvious
 * cases (too short / vague pronoun references / clearly specific / missing
 * referenced content), and only borderline requests spend a real API call
 * on an LLM judge. This keeps the clarity stage cheap at volume while
 * staying accurate on the cases that actually matter.
 *
 * referenceContent is passed in so the attachment/code/email checks can
 * tell the difference between "references a document with nothing
 * attached" and "references a document that's genuinely sitting in the
 * reference-content field" — without it, this function can't see whether
 * real content actually exists anywhere.
 */
export async function checkClarity(prompt: string, referenceContent?: string): Promise<ClarityResult> {
  const trimmed = prompt.trim();
  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
  const lower = trimmed.toLowerCase();
  const hasReferenceContent = Boolean(referenceContent && referenceContent.trim());

  // Obvious case: too short to act on safely
  if (wordCount <= 3) {
    return {
      ambiguous: true,
      question: "Could you give a bit more detail on what you'd like done? A one to three word request doesn't give enough context to act safely.",
      reason: "Heuristic: request under 4 words",
    };
  }

  // Obvious case: a bare greeting with no task attached — the exact gap
  // this rule closes: "Hi , help me" tokenizes to 4 words (the stray
  // space before the comma splits it from "Hi,"), which skips the <=3
  // check above and would otherwise fall through to the LLM judge, whose
  // own instructions say not to flag brevity alone — so a request with
  // genuinely zero task content could slip through as "not ambiguous."
  if (BARE_GREETING_PATTERN.test(trimmed)) {
    return {
      ambiguous: true,
      question: "What would you like help with? A greeting alone doesn't give me a task to act on.",
      reason: "Heuristic: bare greeting with no task content",
    };
  }

  // Obvious case: references an attachment that was never actually provided
  if (!hasReferenceContent && ATTACHMENT_PHRASES.some((p) => lower.includes(p)) && !hasInlineContent(trimmed)) {
    return {
      ambiguous: true,
      question: "I don't see a document attached — could you upload it (or paste its content) before I summarize or analyze it?",
      reason: "Heuristic: references an attachment with no reference content or inline text provided",
    };
  }

  // Obvious case: asks to review/debug/fix code, but no code is present anywhere
  if (CODE_INSTRUCTION_PATTERN.test(trimmed) && !CODE_PRESENCE_PATTERN.test(trimmed + " " + (referenceContent || ""))) {
    return {
      ambiguous: true,
      question: "I don't see any code in your request — could you paste the code you'd like reviewed?",
      reason: "Heuristic: references code with no code content detected",
    };
  }

  // Obvious case: asks to edit an email, but no email content is present
  if (EMAIL_INSTRUCTION_PATTERN.test(trimmed) && !hasReferenceContent && !hasInlineContent(trimmed)) {
    return {
      ambiguous: true,
      question: "I don't see the email text — could you paste the email you'd like rewritten?",
      reason: "Heuristic: references an email with no email content provided",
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
