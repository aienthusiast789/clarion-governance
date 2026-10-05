import { randomUUID } from "crypto";
import type { ConnectorAdapter, SyncResult } from "./common";
import { buildObservedEvent, syncAdapter } from "./common";
import { DIRECTORY, PROJECTS, pick, seeded } from "./directory";

/**
 * Microsoft 365 Copilot. Copilot's inference runs entirely inside Microsoft's
 * pipeline, so Clarion cannot sit in front of it. The only way in is reading
 * interaction records after the fact (Microsoft Graph / Purview audit).
 *
 * Real fetch: set COPILOT_GRAPH_TOKEN and USE_MOCK_COPILOT_DATA=false, and point
 * COPILOT_GRAPH_ENDPOINT at the current Graph path (these endpoints are still
 * evolving — check Microsoft's docs). Needs an Entra app with the relevant
 * admin-consented permissions and Copilot licenses in the tenant.
 */
const COPILOT_GRAPH_ENDPOINT =
  process.env.COPILOT_GRAPH_ENDPOINT || "https://graph.microsoft.com/beta/copilot/users/interactionHistory";

export interface RawCopilotEvent {
  id: string;
  userId: string;
  app: "Word" | "Excel" | "PowerPoint" | "Outlook" | "Teams" | "BusinessChat";
  createdDateTime: string;
  prompt: string;
  response: string;
  project?: string;
}

async function fetchRealCopilotEvents(): Promise<RawCopilotEvent[]> {
  const token = process.env.COPILOT_GRAPH_TOKEN;
  if (!token) throw new Error("COPILOT_GRAPH_TOKEN is not set — cannot fetch real Copilot data.");
  const res = await fetch(COPILOT_GRAPH_ENDPOINT, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Graph API error (${res.status}): ${await res.text()}`);
  const data = await res.json();
  return data.value || [];
}

const SAMPLES: Omit<RawCopilotEvent, "id" | "createdDateTime" | "userId">[] = [
  { app: "Outlook", prompt: "Summarize this email thread with the client and draft a reply confirming the audit timeline", response: "Summary: fieldwork starts on the 14th. Draft reply: Thanks for the update — we confirm the timeline." },
  { app: "Teams", prompt: "Summarize today's engagement status meeting and list action items", response: "Decisions: ship the sampling workbook Friday. Actions: Hannah to update the PBC list, Jonas to notify the client." },
  { app: "Excel", prompt: "Calculate fee variance by engagement for the quarter and highlight anything over 10 percent", response: "Atlas +12%, Beacon +4%, Cedar -2%. Atlas flagged for partner review." },
  { app: "Word", prompt: "Draft the engagement status report for the steering committee", response: "Status: on track. Client contact for questions: j.alvarez@clientco.example, mobile 555-014-2297." },
  { app: "BusinessChat", prompt: "Find the latest signed engagement letter for the Beacon project", response: "Found Beacon_Engagement_Letter_v3.docx, last modified by owen.clarke@northwind.example." },
  { app: "PowerPoint", prompt: "Create a five slide summary of the data modernization workstream for the partner meeting", response: "Slides: scope, current state, target architecture, risks, timeline." },
];

function simulatedCopilot(count = 12): RawCopilotEvent[] {
  const rand = seeded(1017);
  return Array.from({ length: count }, (_, i) => ({
    id: randomUUID(),
    userId: pick(rand, DIRECTORY).email,
    createdDateTime: new Date(Date.now() - Math.floor(rand() * 6 * 24) * 3_600_000 - i * 60_000).toISOString(),
    project: pick(rand, PROJECTS),
    ...SAMPLES[i % SAMPLES.length],
  }));
}

export const copilotAdapter: ConnectorAdapter<RawCopilotEvent> = {
  aiTool: "m365_copilot",
  feedName: "Microsoft Graph interaction history",
  async fetchRaw() {
    const simulated = process.env.USE_MOCK_COPILOT_DATA !== "false";
    return { records: simulated ? simulatedCopilot() : await fetchRealCopilotEvents(), simulated };
  },
  normalize(raw, clientId, simulated) {
    return buildObservedEvent({
      id: raw.id,
      timestamp: raw.createdDateTime,
      clientId,
      aiTool: "m365_copilot",
      agentId: `copilot:${raw.app.toLowerCase()}`,
      person: raw.userId,
      project: raw.project,
      prompt: raw.prompt,
      response: raw.response,
      simulated,
      reason: "Estimated from an ingested audit record, not routed by Clarion",
    });
  },
};

export interface CopilotSyncResult {
  ingested: number;
  flaggedCount: number;
  usedMockData: boolean;
}

/** Kept for the existing /api/connectors/copilot route. */
export async function syncCopilotEvents(clientId: string): Promise<CopilotSyncResult> {
  const r: SyncResult = await syncAdapter(copilotAdapter, clientId);
  return { ingested: r.ingested, flaggedCount: r.flaggedCount, usedMockData: r.simulated };
}
