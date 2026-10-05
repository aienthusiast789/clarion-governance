/**
 * The AI products Clarion knows how to see, and HOW it sees each one.
 *
 *  - "enforce": traffic passes through Clarion's gateway, so a policy can block it before it happens.
 *  - "observe": Clarion reads the vendor's audit/usage feed after the fact. It can report and flag,
 *               but cannot stop the call — the vendor controls that pipeline.
 */
export type AiToolId = "claude" | "m365_copilot" | "chatgpt" | "databricks" | "perplexity";

export interface AiToolInfo {
  id: AiToolId;
  label: string;
  vendor: string;
  mode: "enforce" | "observe";
  /** Where the data really comes from in production. Shown in the UI so nobody has to guess. */
  feed: string;
}

export const AI_TOOLS: Record<AiToolId, AiToolInfo> = {
  claude: { id: "claude", label: "Claude", vendor: "Anthropic", mode: "enforce", feed: "Clarion gateway (live)" },
  m365_copilot: { id: "m365_copilot", label: "Microsoft 365 Copilot", vendor: "Microsoft", mode: "observe", feed: "Microsoft Graph / Purview audit" },
  chatgpt: { id: "chatgpt", label: "ChatGPT Enterprise", vendor: "OpenAI", mode: "observe", feed: "OpenAI Compliance API" },
  databricks: { id: "databricks", label: "Databricks AI", vendor: "Databricks", mode: "observe", feed: "Databricks AI Gateway / system tables" },
  perplexity: { id: "perplexity", label: "Perplexity (consumer)", vendor: "Perplexity", mode: "observe", feed: "Network / CASB log" },
};

export function toolLabel(id: string): string {
  return (AI_TOOLS as Record<string, AiToolInfo>)[id]?.label ?? id;
}

export function isAiToolId(v: unknown): v is AiToolId {
  return typeof v === "string" && v in AI_TOOLS;
}
