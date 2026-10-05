import type { ConnectorAdapter, SyncResult } from "./common";
import { syncAdapter } from "./common";
import { copilotAdapter } from "./copilotConnector";
import { chatgptAdapter } from "./chatgptConnector";
import { databricksAdapter } from "./databricksConnector";
import { shadowAdapter } from "./shadowConnector";
import type { AiToolId } from "./catalog";

/**
 * Every observe-mode feed Clarion can ingest. Claude is not listed because it
 * is not ingested — its traffic passes through the gateway (/api/process) and
 * is recorded live. Adding a new source = one adapter file + one line here.
 */
export const ADAPTERS: Partial<Record<AiToolId, ConnectorAdapter<any>>> = {
  m365_copilot: copilotAdapter,
  chatgpt: chatgptAdapter,
  databricks: databricksAdapter,
  perplexity: shadowAdapter,
};

export function listAdapters() {
  return Object.values(ADAPTERS).map((a) => ({ aiTool: a!.aiTool, feedName: a!.feedName }));
}

export async function syncSource(tool: AiToolId, clientId: string): Promise<SyncResult> {
  const adapter = ADAPTERS[tool];
  if (!adapter) throw new Error(`No ingestion adapter for "${tool}"`);
  return syncAdapter(adapter, clientId);
}

export async function syncAllSources(clientId: string): Promise<SyncResult[]> {
  const out: SyncResult[] = [];
  for (const adapter of Object.values(ADAPTERS)) out.push(await syncAdapter(adapter!, clientId));
  return out;
}
