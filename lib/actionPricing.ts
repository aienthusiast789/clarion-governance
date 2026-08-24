import { ModelTier } from "./types";
import { calculateCost } from "./pricing";

/**
 * Reference pricing table covering the most common real-world usage
 * patterns across Microsoft 365 Copilot, Claude Code, Claude Cowork, and
 * Claude.ai chat — sourced from published Copilot use-case guides and
 * Anthropic's own Cowork/Claude Code workflow documentation (see
 * docs/product-context.md for sources).
 *
 * Token estimates are reasonable approximations for a typical instance of
 * each action, not measured averages — swap in real usage data once you
 * have production traffic. Model tier reflects what the router (lib/router.ts)
 * would realistically pick for that kind of request.
 *
 * Credits are a usage-based billing unit: 1 credit = $0.02 charged, with a
 * 20x markup over raw model cost (CREDIT_MARKUP_MULTIPLIER below). This
 * multiplier is a starting assumption for margin, support, and infra —
 * change it in one place and every row recalculates.
 */

export const CREDIT_UNIT_USD = 0.02;
export const CREDIT_MARKUP_MULTIPLIER = 20;

export type Platform = "copilot" | "claude_code" | "cowork" | "claude_chat";

export interface ActionPricingEntry {
  id: string;
  platform: Platform;
  category: string;
  action: string;
  model: ModelTier;
  tokensIn: number;
  tokensOut: number;
  notes: string;
}

const RAW_ACTIONS: ActionPricingEntry[] = [
  // ---- Microsoft 365 Copilot ------------------------------------------------
  { id: "copilot-email-rewrite", platform: "copilot", category: "Email", action: "Rewrite/polish a short email", model: "haiku", tokensIn: 200, tokensOut: 150, notes: "Outlook — tone/clarity pass on existing draft" },
  { id: "copilot-email-thread-summary", platform: "copilot", category: "Email", action: "Summarize a long email thread", model: "haiku", tokensIn: 3000, tokensOut: 200, notes: "Outlook — condenses 20-30 replies" },
  { id: "copilot-inbox-triage", platform: "copilot", category: "Email", action: "Prioritize/triage inbox", model: "haiku", tokensIn: 1500, tokensOut: 150, notes: "Outlook — ranks by sender/urgency/context" },
  { id: "copilot-meeting-summary", platform: "copilot", category: "Meetings", action: "Meeting summary + action items", model: "haiku", tokensIn: 4000, tokensOut: 400, notes: "Teams — transcript in, structured recap out" },
  { id: "copilot-meeting-to-action", platform: "copilot", category: "Meetings", action: "Meeting-to-action pipeline (summary + Planner tasks + follow-up email)", model: "sonnet", tokensIn: 4000, tokensOut: 800, notes: "Multi-app orchestration across Teams/Planner/Outlook" },
  { id: "copilot-chat-catchup", platform: "copilot", category: "Meetings", action: "Teams chat thread catch-up", model: "haiku", tokensIn: 2000, tokensOut: 200, notes: "Condenses a busy channel" },
  { id: "copilot-excel-formula", platform: "copilot", category: "Data", action: "Generate Excel formula from natural language", model: "sonnet", tokensIn: 1000, tokensOut: 300, notes: "Single-cell/range formula request" },
  { id: "copilot-excel-analysis", platform: "copilot", category: "Data", action: "Multi-step spreadsheet analysis + chart", model: "sonnet", tokensIn: 2000, tokensOut: 600, notes: "Insights + visualization config" },
  { id: "copilot-ppt-deck", platform: "copilot", category: "Documents", action: "Generate 10-slide deck from a document", model: "sonnet", tokensIn: 3000, tokensOut: 1500, notes: "PowerPoint from structured Word content" },
  { id: "copilot-word-report", platform: "copilot", category: "Documents", action: "Draft a long report/document", model: "sonnet", tokensIn: 1500, tokensOut: 2000, notes: "Word — several pages of structured output" },
  { id: "copilot-knowledge-search", platform: "copilot", category: "Search", action: "Cross-app knowledge search (Business Chat)", model: "haiku", tokensIn: 1500, tokensOut: 200, notes: "Finds docs/emails/chats across M365" },
  { id: "copilot-test-cases", platform: "copilot", category: "Dev (Copilot Studio)", action: "Write test cases for a project feature", model: "sonnet", tokensIn: 1500, tokensOut: 800, notes: "Structured test case generation" },
  { id: "copilot-test-suite-complex", platform: "copilot", category: "Dev (Copilot Studio)", action: "Complex test suite (integration + edge cases)", model: "opus", tokensIn: 3000, tokensOut: 2000, notes: "Larger surface area, more reasoning about edge cases" },

  // ---- Claude Code -----------------------------------------------------------
  { id: "code-100-lines", platform: "claude_code", category: "Coding", action: "Write ~100 lines of code for a feature", model: "sonnet", tokensIn: 1500, tokensOut: 1200, notes: "Single-feature implementation, one file" },
  { id: "code-bug-fix", platform: "claude_code", category: "Coding", action: "Debug and fix a single function", model: "sonnet", tokensIn: 800, tokensOut: 400, notes: "Root-cause + patch for a known bug" },
  { id: "code-refactor-module", platform: "claude_code", category: "Coding", action: "Refactor a module/file", model: "sonnet", tokensIn: 3000, tokensOut: 2000, notes: "Single-file structural rework" },
  { id: "code-multirepo-refactor", platform: "claude_code", category: "Coding", action: "Multi-repo refactor (contract changes across services)", model: "opus", tokensIn: 8000, tokensOut: 4000, notes: "Cross-service coordination, higher reasoning load" },
  { id: "code-audit", platform: "claude_code", category: "Review", action: "Codebase audit pass (inherited/unknown repo)", model: "opus", tokensIn: 15000, tokensOut: 3000, notes: "Large read footprint, structured findings" },
  { id: "code-security-review", platform: "claude_code", category: "Review", action: "Security review pass", model: "opus", tokensIn: 10000, tokensOut: 2500, notes: "Paranoid pass across a codebase" },
  { id: "code-doc-gen", platform: "claude_code", category: "Docs", action: "Generate documentation from code", model: "sonnet", tokensIn: 4000, tokensOut: 1500, notes: "Reads source, writes reference docs" },
  { id: "code-dep-upgrade", platform: "claude_code", category: "Maintenance", action: "Locked dependency upgrade flow", model: "sonnet", tokensIn: 3000, tokensOut: 1000, notes: "Upgrade + verify + lockfile update" },
  { id: "code-tdd-loop", platform: "claude_code", category: "Coding", action: "TDD red-green loop (single logic unit)", model: "sonnet", tokensIn: 1000, tokensOut: 600, notes: "Write failing test, then implementation" },
  { id: "code-agent-swarm", platform: "claude_code", category: "Coding", action: "Agent-swarm orchestration (parallel scopes)", model: "opus", tokensIn: 20000, tokensOut: 8000, notes: "Aggregate cost across several concurrent sub-agents" },

  // ---- Claude Cowork ----------------------------------------------------------
  { id: "cowork-organize-folder", platform: "cowork", category: "Files", action: "Organize/rename/sort a local folder", model: "haiku", tokensIn: 1000, tokensOut: 200, notes: "File-centric cleanup task" },
  { id: "cowork-report-from-notes", platform: "cowork", category: "Documents", action: "Generate a report from raw notes", model: "sonnet", tokensIn: 3000, tokensOut: 1500, notes: "Notes/files in, structured deliverable out" },
  { id: "cowork-extract-data-images", platform: "cowork", category: "Data", action: "Extract data from images into a spreadsheet", model: "sonnet", tokensIn: 2000, tokensOut: 500, notes: "Vision + structured extraction" },
  { id: "cowork-analyze-spreadsheet", platform: "cowork", category: "Data", action: "Analyze a spreadsheet for insights", model: "sonnet", tokensIn: 2500, tokensOut: 800, notes: "Multi-step analysis over tabular data" },
  { id: "cowork-draft-presentation", platform: "cowork", category: "Documents", action: "Draft a presentation from source material", model: "sonnet", tokensIn: 3000, tokensOut: 1500, notes: "Desktop-agent equivalent of Copilot's PPT generation" },
  { id: "cowork-weekly-brief", platform: "cowork", category: "Scheduled", action: "Weekly report (scheduled task)", model: "sonnet", tokensIn: 4000, tokensOut: 1200, notes: "Recurring, runs on a cadence via Scheduled Tasks" },
  { id: "cowork-daily-briefing", platform: "cowork", category: "Scheduled", action: "Daily briefing (Slack + calendar + email digest)", model: "haiku", tokensIn: 3000, tokensOut: 400, notes: "High-frequency, low-complexity — ideal Haiku case" },
  { id: "cowork-research-web-files", platform: "cowork", category: "Research", action: "Research combining local files + web search", model: "opus", tokensIn: 6000, tokensOut: 2000, notes: "Multi-source synthesis, higher reasoning load" },

  // ---- Claude.ai chat -----------------------------------------------------------
  { id: "chat-qa", platform: "claude_chat", category: "General", action: "General Q&A / brainstorming turn", model: "haiku", tokensIn: 300, tokensOut: 300, notes: "Typical single chat turn" },
  { id: "chat-doc-analysis", platform: "claude_chat", category: "Documents", action: "Long document upload + analysis", model: "sonnet", tokensIn: 8000, tokensOut: 600, notes: "Large input, concise synthesized output" },
  { id: "chat-creative-writing", platform: "claude_chat", category: "Writing", action: "Creative writing (article/blog post)", model: "sonnet", tokensIn: 500, tokensOut: 1500, notes: "Long-form generation, short prompt" },
  { id: "chat-image-analysis", platform: "claude_chat", category: "Vision", action: "Image analysis/description", model: "haiku", tokensIn: 1500, tokensOut: 300, notes: "Vision tokens + short description" },
  { id: "chat-translation", platform: "claude_chat", category: "General", action: "Translation", model: "haiku", tokensIn: 500, tokensOut: 500, notes: "Roughly symmetric in/out length" },
  { id: "chat-strategy-advice", platform: "claude_chat", category: "General", action: "Complex reasoning / strategy advice", model: "opus", tokensIn: 1500, tokensOut: 1200, notes: "Higher-stakes, multi-factor reasoning" },
];

export interface PricedAction extends ActionPricingEntry {
  rawCostUsd: number;
  chargedUsd: number;
  credits: number;
}

export function computeActionPricing(): PricedAction[] {
  return RAW_ACTIONS.map((entry) => {
    const rawCostUsd = calculateCost(entry.model, entry.tokensIn, entry.tokensOut);
    const credits = Math.max(1, Math.ceil(rawCostUsd * (CREDIT_MARKUP_MULTIPLIER / CREDIT_UNIT_USD)));
    const chargedUsd = Math.round(credits * CREDIT_UNIT_USD * 100) / 100;
    return { ...entry, rawCostUsd, chargedUsd, credits };
  });
}

export const ACTION_PRICING: PricedAction[] = computeActionPricing();

export const PLATFORM_LABELS: Record<Platform, string> = {
  copilot: "Microsoft 365 Copilot",
  claude_code: "Claude Code",
  cowork: "Claude Cowork",
  claude_chat: "Claude.ai chat",
};
