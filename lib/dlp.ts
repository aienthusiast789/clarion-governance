import { DlpFlag, FlagCategory } from "./types";

/**
 * Pattern-based sensitive data detector. This is deliberately simple
 * (regex, no ML classifier) so the MVP is transparent and dependency-free.
 * A production version would add named-entity/context-aware classification
 * per the earlier architecture discussion (Nightfall/Strac-style ~95%
 * accuracy vs regex's much lower recall on unstructured PII).
 */
const PATTERNS: { category: FlagCategory; regex: RegExp }[] = [
  // Bank details have no distinctive shape, so a label must come before the
  // number. Unlabelled numbers are missed. Listed first so that redaction
  // labels them as bank details rather than as phone or card numbers.
  { category: "bank_account", regex: /\b(?:routing|aba)(?:\s+transit)?(?:\s+(?:number|num\b|no\b\.?))?(?:\s+is)?\s*[:#=-]?\s*\d{9}\b/gi },
  { category: "bank_account", regex: /\b(?:(?:bank|checking|savings)\s+(?:account|acct\b\.?)(?:\s+(?:number|num\b|no\b\.?))?|(?:account|acct\b\.?)\s+(?:number|num\b|no\b\.?)|(?:account|acct\b\.?)\s*#)(?:\s+is)?\s*[:#=-]?\s*\d(?:[ -]?\d){5,16}\b/gi },
  { category: "bank_account", regex: /\bIBAN(?:\s+(?:number|no\b\.?))?(?:\s+is)?\s*[:#=-]?\s*[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}\b/gi },
  { category: "email", regex: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g },
  { category: "phone", regex: /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g },
  { category: "ssn", regex: /\b\d{3}-\d{2}-\d{4}\b/g },
  { category: "credit_card", regex: /\b(?:\d[ -]*?){13,16}\b/g },
  { category: "api_key", regex: /\bsk-(?:ant|proj)-[a-zA-Z0-9_-]{16,}|\b(?:sk|pk|api)[-_][a-zA-Z0-9]{16,}\b/gi },
  { category: "aws_key", regex: /\bAKIA[0-9A-Z]{16}\b/g },
];

export function scanForSensitiveData(text: string, location: "prompt" | "response"): DlpFlag[] {
  const counts = new Map<FlagCategory, number>();
  for (const { category, regex } of PATTERNS) {
    const matches = text.match(regex);
    if (matches && matches.length > 0) {
      counts.set(category, (counts.get(category) ?? 0) + matches.length);
    }
  }
  return Array.from(counts, ([category, count]) => ({ category, count, location }));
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
  bank_account: "Bank account details",
};
