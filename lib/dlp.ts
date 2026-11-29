import { DlpFlag, FlagCategory } from "./types";

/**
 * Pattern-based sensitive data detector. This is deliberately simple
 * (regex, no ML classifier) so the MVP is transparent and dependency-free.
 * A production version would add named-entity/context-aware classification
 * per the earlier architecture discussion (Nightfall/Strac-style ~95%
 * accuracy vs regex's much lower recall on unstructured PII).
 */
const PATTERNS: { category: FlagCategory; regex: RegExp }[] = [
  { category: "email", regex: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g },
  { category: "phone", regex: /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g },
  { category: "ssn", regex: /\b\d{3}-\d{2}-\d{4}\b/g },
  { category: "credit_card", regex: /\b(?:\d[ -]*?){13,16}\b/g },
  { category: "api_key", regex: /\bsk-(?:ant|proj)-[a-zA-Z0-9_-]{16,}|\b(?:sk|pk|api)[-_][a-zA-Z0-9]{16,}\b/gi },
  { category: "aws_key", regex: /\bAKIA[0-9A-Z]{16}\b/g },
];

export function scanForSensitiveData(text: string, location: "prompt" | "response"): DlpFlag[] {
  const flags: DlpFlag[] = [];
  for (const { category, regex } of PATTERNS) {
    const matches = text.match(regex);
    if (matches && matches.length > 0) {
      flags.push({ category, count: matches.length, location });
    }
  }
  return flags;
}

/**
 * Phase 5: real redaction, not just counting — replaces each matched span
 * with a category-labeled placeholder. Deliberately a separate function
 * from scanForSensitiveData rather than a modification to it: that
 * function is used throughout the existing pipeline purely as a risk
 * signal (count matters, not the literal matched text), and changing its
 * behavior would be exactly the kind of "weaken existing DLP
 * functionality" the build rules warn against. This reuses the same
 * PATTERNS array, so redaction and detection can never drift out of sync
 * with each other.
 */
export function redactSensitiveData(text: string): string {
  let redacted = text;
  for (const { category, regex } of PATTERNS) {
    redacted = redacted.replace(regex, `[REDACTED:${category}]`);
  }
  return redacted;
}

export const FLAG_LABELS: Record<FlagCategory, string> = {
  email: "Email address",
  phone: "Phone number",
  ssn: "Social Security Number",
  credit_card: "Credit card number",
  api_key: "API key",
  aws_key: "AWS access key",
};
