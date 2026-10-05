import { randomUUID } from "crypto";
import type { ConnectorAdapter } from "./common";
import { buildObservedEvent } from "./common";
import { DIRECTORY, seeded, pick } from "./directory";

/**
 * Databricks (AI Gateway / model serving usage and inference tables). Databricks
 * records each request to a serving endpoint, including real token counts, in
 * system tables and optional payload logging. Clarion reads those; blocking
 * would have to be configured in Databricks AI Gateway itself.
 *
 * Real fetch: set DATABRICKS_HOST, DATABRICKS_TOKEN, DATABRICKS_WAREHOUSE_ID
 * and USE_MOCK_DATABRICKS_DATA=false, then implement the SQL call in
 * fetchRealUsage (kept as a clearly-marked stub: it needs a real workspace).
 * Field names are modeled on the public description of the usage tables —
 * confirm them against your workspace's current schema.
 */
export interface RawDatabricksUsage {
  request_id: string;
  event_time: string;
  requester: string;
  endpoint_name: string;
  destination_model: string;
  input_tokens: number;
  output_tokens: number;
  status_code: number;
  workspace_project?: string;
  request_payload?: string;
  response_payload?: string;
}

async function fetchRealUsage(): Promise<RawDatabricksUsage[]> {
  if (!process.env.DATABRICKS_HOST || !process.env.DATABRICKS_TOKEN || !process.env.DATABRICKS_WAREHOUSE_ID) {
    throw new Error("DATABRICKS_HOST, DATABRICKS_TOKEN and DATABRICKS_WAREHOUSE_ID must be set.");
  }
  throw new Error("Live Databricks query is not implemented yet — needs a real workspace to develop against.");
}

const SAMPLES = [
  { endpoint: "dbx-assistant", prompt: "Write a Spark SQL query that deduplicates the customer dimension by latest updated_at", response: "SELECT * FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY id ORDER BY updated_at DESC) rn FROM dim_customer) WHERE rn = 1" },
  { endpoint: "dbx-assistant", prompt: "Explain why this Delta merge is slow and how to speed it up", response: "Add a partition filter to the merge condition and compact small files with OPTIMIZE." },
  { endpoint: "genie-finance", prompt: "Show total fees by engagement for the last quarter", response: "Atlas $412k, Beacon $268k, Cedar $190k, Delta $355k." },
  { endpoint: "dbx-assistant", prompt: "Generate a cleanup script to drop all the old staging tables", response: "DROP TABLE staging.orders_2022; DROP TABLE staging.orders_2023; DROP TABLE staging.customers_tmp;" },
  { endpoint: "genie-finance", prompt: "List customers whose contact email is missing and show their phone numbers", response: "Found 31 customers. Example: 555-014-2297, 555-018-4410." },
];

function simulatedUsage(count = 14): RawDatabricksUsage[] {
  const rand = seeded(777);
  const team = DIRECTORY.filter((p) => ["Technology", "Advisory", "Audit"].includes(p.department));
  return Array.from({ length: count }, (_, i) => {
    const s = SAMPLES[i % SAMPLES.length];
    return {
      request_id: randomUUID(),
      event_time: new Date(Date.now() - Math.floor(rand() * 6 * 24) * 3_600_000 - i * 120_000).toISOString(),
      requester: pick(rand, team).email,
      endpoint_name: s.endpoint,
      destination_model: pick(rand, ["databricks-meta-llama-3-3-70b-instruct", "databricks-claude-sonnet", "databricks-dbrx-instruct"]),
      input_tokens: Math.round(300 + rand() * 2500),
      output_tokens: Math.round(100 + rand() * 900),
      status_code: 200,
      workspace_project: "Delta — Data Modernization",
      request_payload: s.prompt,
      response_payload: s.response,
    };
  });
}

export const databricksAdapter: ConnectorAdapter<RawDatabricksUsage> = {
  aiTool: "databricks",
  feedName: "Databricks AI Gateway usage and inference tables",
  async fetchRaw() {
    const simulated = process.env.USE_MOCK_DATABRICKS_DATA !== "false";
    return { records: simulated ? simulatedUsage() : await fetchRealUsage(), simulated };
  },
  normalize(raw, clientId, simulated) {
    return buildObservedEvent({
      id: raw.request_id,
      timestamp: raw.event_time,
      clientId,
      aiTool: "databricks",
      agentId: `databricks:${raw.endpoint_name}`,
      person: raw.requester,
      project: raw.workspace_project,
      prompt: raw.request_payload ?? "(payload logging not enabled)",
      response: raw.response_payload ?? "",
      inputTokens: raw.input_tokens,
      outputTokens: raw.output_tokens,
      simulated,
      reason: `Token counts reported by Databricks (${raw.destination_model}); cost estimated at list rates`,
    });
  },
};
