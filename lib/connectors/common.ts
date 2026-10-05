import { randomUUID } from "crypto";
import type { PipelineEvent, ModelTier } from "../types";
import { scanForSensitiveData } from "../dlp";
import { scanForDestructiveActions } from "../actionSafety";
import { calculateCost, estimateTokens, MODEL_CONFIG } from "../pricing";
import { addEvent } from "../db";
import type { AiToolId } from "./catalog";

/**
 * The common contract every adapter implements. An adapter does two things:
 *  1. fetchRaw()  — get records in the vendor's own format (real API in production, simulated in the demo)
 *  2. normalize() — turn ONE vendor record into Clarion's PipelineEvent
 * Everything downstream (dashboard, registry, reports) only ever sees PipelineEvent.
 */
export interface ConnectorAdapter<Raw = unknown> {
  aiTool: AiToolId;
  /** Human label for the feed, e.g. "Microsoft Graph interaction history". */
  feedName: string;
  fetchRaw(): Promise<{ records: Raw[]; simulated: boolean }>;
  normalize(raw: Raw, clientId: string, simulated: boolean): PipelineEvent;
}

export interface SyncResult {
  aiTool: AiToolId;
  ingested: number;
  flaggedCount: number;
  simulated: boolean;
}

/** Heuristic tier for text we did not route ourselves — same idea as lib/router.ts, applied after the fact. */
export function classifyTier(text: string): ModelTier {
  const words = text.split(/\s+/).length;
  if (words < 8) return "haiku";
  if (words > 20 || /calculate|analy[sz]e|draft|review|compare/i.test(text)) return "sonnet";
  return "haiku";
}

export interface ObservedInput {
  id?: string;
  timestamp: string;
  clientId: string;
  aiTool: AiToolId;
  agentId: string;
  person?: string;
  project?: string;
  prompt: string;
  response: string;
  simulated: boolean;
  /** When the vendor reports real token counts, use them; otherwise they are estimated from text. */
  inputTokens?: number;
  outputTokens?: number;
  /** Cost is only meaningful when the model is known/priced; otherwise 0. */
  priced?: boolean;
  reason: string;
}

/**
 * Builds a PipelineEvent for an event Clarion OBSERVED rather than routed.
 * Content is scanned for sensitive data the same way gateway traffic is.
 */
export function buildObservedEvent(i: ObservedInput): PipelineEvent {
  const tier = classifyTier(i.prompt);
  const inputTokens = i.inputTokens ?? (i.prompt ? estimateTokens(i.prompt) : 0);
  const outputTokens = i.outputTokens ?? (i.response ? estimateTokens(i.response) : 0);
  const priced = i.priced !== false;
  const flags = [...scanForSensitiveData(i.prompt, "prompt"), ...scanForSensitiveData(i.response, "response")];
  const actionFlags = scanForDestructiveActions(i.response, "response");
  return {
    id: i.id ?? randomUUID(),
    timestamp: i.timestamp,
    clientId: i.clientId,
    agentId: i.agentId,
    source: i.aiTool === "m365_copilot" ? "copilot" : "ingested",
    aiTool: i.aiTool,
    project: i.project,
    person: i.person,
    feedMode: i.simulated ? "simulated" : "live",
    originalPrompt: i.prompt,
    optimizedPrompt: i.prompt,
    clarity: { ambiguous: false, reason: "Observed after the fact — not intercepted before execution" },
    router: {
      tier,
      model: MODEL_CONFIG[tier].model,
      reason: i.reason,
      score: 0,
      effort: "medium",
      effortReason: "Not determined by Clarion — this vendor's inference is not routed through the gateway",
    },
    response: i.response,
    inputTokens,
    outputTokens,
    costUsd: priced ? calculateCost(tier, inputTokens, outputTokens) : 0,
    flags,
    actionFlags,
    mocked: i.simulated,
    latencyMs: 0,
  };
}

export async function syncAdapter<Raw>(adapter: ConnectorAdapter<Raw>, clientId: string): Promise<SyncResult> {
  const { records, simulated } = await adapter.fetchRaw();
  let flaggedCount = 0;
  for (const raw of records) {
    const event = adapter.normalize(raw, clientId, simulated);
    if (event.flags.length > 0 || event.actionFlags.length > 0) flaggedCount += 1;
    await addEvent(event);
  }
  return { aiTool: adapter.aiTool, ingested: records.length, flaggedCount, simulated };
}
