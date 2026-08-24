import { randomUUID } from "crypto";
import { PipelineEvent, ModelTier } from "../types";
import { scanForSensitiveData } from "../dlp";
import { calculateCost, estimateTokens, MODEL_CONFIG } from "../pricing";
import { addEvent } from "../db";

/**
 * Copilot integration path. Unlike custom agents, Microsoft 365 Copilot's
 * own inference calls can't be proxied or intercepted — Microsoft controls
 * that pipeline end to end. The only way in is log/event ingestion: pull
 * interaction records after the fact from Microsoft Graph and/or Purview
 * Audit, then normalize them into the same event shape everything else in
 * this app uses.
 *
 * This file is a real, working normalizer + ingestion loop, but the actual
 * Graph fetch is stubbed to mock data by default, because hitting the real
 * API requires an Azure AD app registration with Copilot/Purview audit
 * permissions on an actual M365 tenant — not something a portfolio demo
 * can provide out of the box. Set COPILOT_GRAPH_TOKEN and flip
 * USE_MOCK_COPILOT_DATA to false once you have real tenant access, and
 * point COPILOT_GRAPH_ENDPOINT at the current Graph endpoint for Copilot
 * interaction/audit data — check Microsoft's docs for the current path,
 * since Graph endpoints for this are still evolving as of 2026.
 */

const COPILOT_GRAPH_ENDPOINT =
  process.env.COPILOT_GRAPH_ENDPOINT || "https://graph.microsoft.com/beta/copilot/users/interactionHistory";

interface RawCopilotEvent {
  id: string;
  userId: string;
  app: "Word" | "Excel" | "PowerPoint" | "Outlook" | "Teams" | "BusinessChat";
  createdDateTime: string;
  prompt: string;
  response: string;
}

async function fetchRealCopilotEvents(): Promise<RawCopilotEvent[]> {
  const token = process.env.COPILOT_GRAPH_TOKEN;
  if (!token) {
    throw new Error("COPILOT_GRAPH_TOKEN is not set — cannot fetch real Copilot data.");
  }
  const res = await fetch(COPILOT_GRAPH_ENDPOINT, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`Graph API error (${res.status}): ${await res.text()}`);
  }
  const data = await res.json();
  return data.value || [];
}

function generateMockCopilotEvents(count = 5): RawCopilotEvent[] {
  const samples: Omit<RawCopilotEvent, "id" | "createdDateTime" | "userId">[] = [
    { app: "Outlook", prompt: "Summarize this email thread and draft a reply", response: "Summary: the client is asking about invoice #4521, due next week. Draft reply: Thanks for reaching out — invoice #4521 is on track for the 15th." },
    { app: "Teams", prompt: "Summarize today's product sync meeting", response: "Key decisions: ship the v2 API by Friday. Action items: Priya to update docs, Sam to notify partners." },
    { app: "Excel", prompt: "Calculate Q3 revenue growth by region", response: "West: +12%, East: +4%, Central: -2% (flagged for review)." },
    { app: "Word", prompt: "Draft a project status report for leadership", response: "Status: on track. Contact for questions: jane.doe@example.com, ext 4521." },
    { app: "BusinessChat", prompt: "Find the latest contract with Acme Corp", response: "Found: Acme_MSA_2026.docx, last modified by john.smith@example.com on Aug 2, 2026." },
  ];
  return Array.from({ length: count }, (_, i) => ({
    id: randomUUID(),
    userId: `user-${(i % 3) + 1}`,
    createdDateTime: new Date(Date.now() - i * 3_600_000).toISOString(),
    ...samples[i % samples.length],
  }));
}

/** Heuristic tier assignment for ingested Copilot events — same scoring logic as lib/router.ts, applied after the fact rather than before a call we don't control. */
function classifyTier(prompt: string): ModelTier {
  const words = prompt.split(/\s+/).length;
  if (words < 8) return "haiku";
  if (words > 20 || /calculate|analy[sz]e|draft/i.test(prompt)) return "sonnet";
  return "haiku";
}

export interface CopilotSyncResult {
  ingested: number;
  flaggedCount: number;
  usedMockData: boolean;
}

export async function syncCopilotEvents(clientId: string): Promise<CopilotSyncResult> {
  const useMock = process.env.USE_MOCK_COPILOT_DATA !== "false";
  const raw = useMock ? generateMockCopilotEvents() : await fetchRealCopilotEvents();

  let flaggedCount = 0;

  for (const item of raw) {
    const tier = classifyTier(item.prompt);
    const inputTokens = estimateTokens(item.prompt);
    const outputTokens = estimateTokens(item.response);
    const costUsd = calculateCost(tier, inputTokens, outputTokens);
    const flags = [
      ...scanForSensitiveData(item.prompt, "prompt"),
      ...scanForSensitiveData(item.response, "response"),
    ];
    if (flags.length > 0) flaggedCount += 1;

    const event: PipelineEvent = {
      id: item.id,
      timestamp: item.createdDateTime,
      clientId,
      agentId: `copilot:${item.app.toLowerCase()}:${item.userId}`,
      source: "copilot",
      originalPrompt: item.prompt,
      optimizedPrompt: item.prompt,
      clarity: { ambiguous: false, reason: "Copilot requests are not intercepted pre-execution — logged after the fact" },
      router: {
        tier,
        model: MODEL_CONFIG[tier].model,
        reason: "Estimated from ingested log, not actually routed",
        score: 0,
        effort: "medium",
        effortReason: "Not determined by this service — Copilot's own inference is not routed by this pipeline",
      },
      response: item.response,
      inputTokens,
      outputTokens,
      costUsd,
      flags,
      actionFlags: [],
      mocked: useMock,
      latencyMs: 0,
    };
    await addEvent(event);
  }

  return { ingested: raw.length, flaggedCount, usedMockData: useMock };
}
