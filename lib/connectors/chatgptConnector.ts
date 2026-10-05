import { randomUUID } from "crypto";
import type { ConnectorAdapter } from "./common";
import { buildObservedEvent } from "./common";
import { DIRECTORY, PROJECTS, pick, seeded } from "./directory";

/**
 * ChatGPT Enterprise. OpenAI exposes workspace conversation logs through its
 * Compliance API (enabled per workspace by OpenAI/your admin). Clarion reads
 * those logs; it cannot block a ChatGPT conversation.
 *
 * Real fetch: set CHATGPT_COMPLIANCE_URL and CHATGPT_COMPLIANCE_KEY and
 * USE_MOCK_CHATGPT_DATA=false. The record shape below is modeled on the public
 * description of that API — confirm field names against OpenAI's current docs
 * before relying on it in production.
 */
export interface RawChatGptConversation {
  id: string;
  created_at: number; // unix seconds
  user_email: string;
  model: string;
  gpt_name?: string;
  workspace_project?: string;
  messages: { role: "user" | "assistant"; content: string }[];
}

async function fetchRealConversations(): Promise<RawChatGptConversation[]> {
  const url = process.env.CHATGPT_COMPLIANCE_URL;
  const key = process.env.CHATGPT_COMPLIANCE_KEY;
  if (!url || !key) throw new Error("CHATGPT_COMPLIANCE_URL and CHATGPT_COMPLIANCE_KEY must be set.");
  const res = await fetch(url, { headers: { Authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`Compliance API error (${res.status}): ${await res.text()}`);
  const data = await res.json();
  return data.data || data.conversations || [];
}

const SAMPLES: { prompt: string; response: string; gpt?: string }[] = [
  { prompt: "Draft a memo explaining the revenue recognition treatment for multi-year software contracts under ASC 606", response: "Memo outline: performance obligations, transaction price, allocation, timing of recognition." },
  { prompt: "Summarize the key differences between the two versions of this client's tax position paper", response: "Version 2 changes the nexus analysis and removes the safe harbor argument." },
  { prompt: "Rewrite this client email to be more concise. Client SSN for the form is 123-45-6789", response: "Hi Dana, attaching the completed form. Please confirm receipt." },
  { prompt: "Brainstorm interview questions for a senior data engineer joining the modernization team", response: "Ask about incremental loads, schema evolution, data quality contracts, and cost control." },
  { prompt: "Analyze this sample of journal entries and list unusual patterns an auditor should test", response: "Round-dollar entries, weekend postings, entries just below approval thresholds." },
];

function simulatedConversations(count = 14): RawChatGptConversation[] {
  const rand = seeded(2024);
  return Array.from({ length: count }, (_, i) => {
    const s = SAMPLES[i % SAMPLES.length];
    return {
      id: `conv_${randomUUID().slice(0, 12)}`,
      created_at: Math.floor((Date.now() - Math.floor(rand() * 6 * 24) * 3_600_000 - i * 90_000) / 1000),
      user_email: pick(rand, DIRECTORY).email,
      model: pick(rand, ["gpt-4o", "gpt-4.1", "o3-mini"]),
      workspace_project: pick(rand, PROJECTS),
      messages: [
        { role: "user", content: s.prompt },
        { role: "assistant", content: s.response },
      ],
    };
  });
}

export const chatgptAdapter: ConnectorAdapter<RawChatGptConversation> = {
  aiTool: "chatgpt",
  feedName: "OpenAI Compliance API conversation logs",
  async fetchRaw() {
    const simulated = process.env.USE_MOCK_CHATGPT_DATA !== "false";
    return { records: simulated ? simulatedConversations() : await fetchRealConversations(), simulated };
  },
  normalize(raw, clientId, simulated) {
    const prompt = raw.messages.filter((m) => m.role === "user").map((m) => m.content).join("\n");
    const response = raw.messages.filter((m) => m.role === "assistant").map((m) => m.content).join("\n");
    return buildObservedEvent({
      id: randomUUID(),
      timestamp: new Date(raw.created_at * 1000).toISOString(),
      clientId,
      aiTool: "chatgpt",
      agentId: `chatgpt:${raw.model}`,
      person: raw.user_email,
      project: raw.workspace_project,
      prompt,
      response,
      simulated,
      reason: `Estimated from a ChatGPT Enterprise log (${raw.model}), not routed by Clarion`,
    });
  },
};
