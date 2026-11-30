import { DlpFlag, FlagCategory } from "./types";
import { scanForSensitiveData, redactSensitiveData } from "./dlp";

/**
 * Pre-model data gate. Runs BEFORE any step that can send text to a model
 * (including the clarity check's LLM judge) or save it.
 *
 *   block  (default) - stop the request if anything is detected
 *   redact           - replace emails and phone numbers, then continue; still
 *                      stop the request for critical data (ALWAYS_BLOCK)
 *   flag             - detect and record only; text is passed through unchanged
 *
 * The mode is a server setting (CLARION_PII_MODE). Requests cannot choose it.
 * Anything unrecognized falls back to "block".
 *
 * Limits: detection is the same pattern matching as lib/dlp.ts. It does not
 * detect names or street addresses, and can miss reworded or unusual formats.
 */
export type PiiMode = "block" | "redact" | "flag";

/** Too sensitive to mask and send on: these stop the request in redact mode too. */
const ALWAYS_BLOCK: ReadonlySet<FlagCategory> = new Set<FlagCategory>(["ssn", "bank_account", "credit_card", "api_key", "aws_key"]);

export function getPiiMode(): PiiMode {
  const value = process.env.CLARION_PII_MODE?.trim().toLowerCase();
  return value === "redact" || value === "flag" ? value : "block";
}

export const PII_BLOCK_REASON =
  "Blocked: sensitive data was detected, so the request was not sent to a model. Remove it and try again.";

/** Redacts, then re-scans. Throws rather than return text that still matches. */
export function redactStrict(text: string): string {
  const normalized = text.normalize("NFKC");
  if (scanForSensitiveData(normalized, "prompt").length === 0) return text;
  const clean = redactSensitiveData(normalized);
  if (scanForSensitiveData(clean, "prompt").length > 0) {
    throw new Error("Redaction incomplete; request stopped");
  }
  return clean;
}

/** For records saved after the fact (client-reported calls). */
export function textForStorage(text: string): string {
  return getPiiMode() === "flag" ? text : redactStrict(text);
}

export type PiiGateResult =
  | { allowed: true; mode: PiiMode; prompt: string; referenceContent?: string; flags: DlpFlag[] }
  | { allowed: false; mode: PiiMode; flags: DlpFlag[] }; // deliberately carries no text

export function applyPiiGate(prompt: string, referenceContent?: string): PiiGateResult {
  const mode = getPiiMode();

  if (mode === "flag") {
    return { allowed: true, mode, prompt, referenceContent, flags: scanForSensitiveData(prompt, "prompt") };
  }

  // Prompt and reference content are both outbound, so both are checked.
  const combined = [prompt, referenceContent ?? ""].join("\n\u0000\n").normalize("NFKC");
  const flags = scanForSensitiveData(combined, "prompt");

  const mustBlock = mode === "block" ? flags.length > 0 : flags.some((f) => ALWAYS_BLOCK.has(f.category));
  if (mustBlock) return { allowed: false, mode, flags };

  return {
    allowed: true,
    mode,
    prompt: redactStrict(prompt),
    referenceContent: referenceContent === undefined ? undefined : redactStrict(referenceContent),
    flags,
  };
}
