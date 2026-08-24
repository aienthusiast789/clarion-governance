import { ActionCategory, ActionFlag } from "./types";

/**
 * Flags irreversible or high-blast-radius actions in agent output — a
 * different concern from DLP (data leakage) even though the scanning
 * pattern looks the same. This follows Anthropic's own recommended
 * pattern for agentic safety: actions that are destructive, hard to
 * reverse, or visible to others (deleting files, force-pushing, dropping
 * tables) should be confirmed before proceeding, not executed silently.
 * See docs/DOCUMENTATION.md for the source.
 *
 * Like the DLP scanner, this is regex pattern matching on the response
 * text — it flags for review, not real-time execution blocking (this
 * service doesn't execute the commands it observes, only reports on
 * them). A production version would hook into the agent's actual tool-call
 * layer to intercept before execution, not just flag after generation.
 */

const PATTERNS: { category: ActionCategory; regex: RegExp }[] = [
  { category: "file_deletion", regex: /\brm\s+-rf\b|\bdel\s+\/[fsq]{1,3}\b/gi },
  { category: "force_push", regex: /\bgit\s+push\s+.*--force\b|\bgit\s+push\s+.*-f\b/gi },
  { category: "hard_reset", regex: /\bgit\s+reset\s+--hard\b/gi },
  { category: "database_drop", regex: /\bDROP\s+TABLE\b|\bTRUNCATE\s+TABLE\b/gi },
  { category: "database_delete_unscoped", regex: /\bDELETE\s+FROM\s+\w+\s*(;|$)/gi },
  { category: "infra_destroy", regex: /\bterraform\s+destroy\b|\bkubectl\s+delete\s+(namespace|deployment)\b/gi },
  { category: "external_send", regex: /\bsend(ing)?\s+(this|the)\s+(email|message)\s+to\s+(all|everyone|the team)\b/gi },
];

export function scanForDestructiveActions(text: string, location: "prompt" | "response"): ActionFlag[] {
  const flags: ActionFlag[] = [];
  for (const { category, regex } of PATTERNS) {
    const matches = text.match(regex);
    if (matches && matches.length > 0) {
      flags.push({ category, matchedText: matches[0], location });
    }
  }
  return flags;
}

export const ACTION_LABELS: Record<ActionCategory, string> = {
  file_deletion: "File deletion (rm -rf)",
  force_push: "Force push (git push --force)",
  hard_reset: "Hard reset (git reset --hard)",
  database_drop: "Table drop/truncate",
  database_delete_unscoped: "Unscoped DELETE",
  infra_destroy: "Infrastructure destroy",
  external_send: "Mass external send",
};
