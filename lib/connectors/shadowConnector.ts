import { randomUUID } from "crypto";
import type { ConnectorAdapter } from "./common";
import { buildObservedEvent } from "./common";
import { DIRECTORY, seeded, pick } from "./directory";

/**
 * Shadow AI discovery. Employees using consumer AI sites outside any approved
 * contract show up in network / CASB / proxy logs as domain visits — Clarion
 * sees THAT it happened and who, but never the prompt content. This feed
 * exists to demonstrate discovery: the tool is deliberately not in the registry.
 *
 * Real feed: export from your secure web gateway / CASB (Netskope, Zscaler,
 * Defender for Cloud Apps, ...). No credentials are wired here.
 */
export interface RawNetworkLog {
  timestamp: string;
  user: string;
  domain: string;
  category: "generative-ai";
  bytes_out: number;
  action: "allowed" | "blocked";
}

function simulatedLogs(count = 9): RawNetworkLog[] {
  const rand = seeded(4242);
  return Array.from({ length: count }, (_, i) => ({
    timestamp: new Date(Date.now() - Math.floor(rand() * 5 * 24) * 3_600_000 - i * 45_000).toISOString(),
    user: pick(rand, DIRECTORY.filter((p) => p.department !== "Risk")).email,
    domain: "www.perplexity.ai",
    category: "generative-ai",
    bytes_out: Math.round(2_000 + rand() * 60_000),
    action: "allowed",
  }));
}

export const shadowAdapter: ConnectorAdapter<RawNetworkLog> = {
  aiTool: "perplexity",
  feedName: "Network / CASB log (generative-AI category)",
  async fetchRaw() {
    return { records: simulatedLogs(), simulated: true };
  },
  normalize(raw, clientId, simulated) {
    return buildObservedEvent({
      id: randomUUID(),
      timestamp: raw.timestamp,
      clientId,
      aiTool: "perplexity",
      agentId: `web:${raw.domain}`,
      person: raw.user,
      prompt: "(content not visible — network log only)",
      response: "",
      inputTokens: 0,
      outputTokens: 0,
      priced: false,
      simulated,
      reason: "Seen in a network log; Clarion cannot read the prompt",
    });
  },
};
