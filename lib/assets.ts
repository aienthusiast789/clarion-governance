import { randomUUID } from "crypto";
import { ensureSchema, getPool } from "./pgClient";

/**
 * AI asset registry: the organization's inventory of AI systems. Anything that
 * shows up in event traffic but is NOT here is, by definition, unregistered
 * ("shadow") AI — see lib/estate.ts.
 */
export const RISK_TIERS = ["minimal", "limited", "high"] as const;
export type RiskTier = (typeof RISK_TIERS)[number];
export const ASSET_STATUSES = ["approved", "under_review", "suspended"] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];
export const SENSITIVITIES = ["public", "internal", "confidential", "restricted"] as const;
export type Sensitivity = (typeof SENSITIVITIES)[number];

export interface AiAsset {
  id: string;
  clientId: string;
  name: string;
  aiTool: string;
  kind: string;
  vendor: string;
  ownerName: string;
  department: string;
  project: string | null;
  dataSensitivity: Sensitivity;
  riskTier: RiskTier;
  riskRationale: string;
  status: AssetStatus;
  /** "enforce" = Clarion can block it at the gateway; "observe" = report and flag only. */
  enforcement: "enforce" | "observe";
  lastReview: string | null;
  createdAt: string;
  updatedAt: string;
}

function rowToAsset(r: Record<string, unknown>): AiAsset {
  const lr = r.last_review as Date | string | null;
  return {
    id: r.id as string,
    clientId: r.client_id as string,
    name: r.name as string,
    aiTool: r.ai_tool as string,
    kind: r.kind as string,
    vendor: r.vendor as string,
    ownerName: r.owner_name as string,
    department: r.department as string,
    project: (r.project as string) ?? null,
    dataSensitivity: r.data_sensitivity as Sensitivity,
    riskTier: r.risk_tier as RiskTier,
    riskRationale: r.risk_rationale as string,
    status: r.status as AssetStatus,
    enforcement: r.enforcement as "enforce" | "observe",
    lastReview: lr ? (lr instanceof Date ? lr.toISOString().slice(0, 10) : String(lr).slice(0, 10)) : null,
    createdAt: (r.created_at as Date).toISOString(),
    updatedAt: (r.updated_at as Date).toISOString(),
  };
}

export async function listAssets(clientId: string): Promise<AiAsset[]> {
  await ensureSchema();
  const r = await getPool().query("SELECT * FROM ai_assets WHERE client_id = $1 ORDER BY name", [clientId]);
  return r.rows.map(rowToAsset);
}

export async function getAsset(clientId: string, id: string): Promise<AiAsset | null> {
  await ensureSchema();
  const r = await getPool().query("SELECT * FROM ai_assets WHERE client_id = $1 AND id = $2", [clientId, id]);
  return r.rows[0] ? rowToAsset(r.rows[0]) : null;
}

export interface AssetInput {
  name: string;
  aiTool: string;
  kind?: string;
  vendor?: string;
  ownerName?: string;
  department?: string;
  project?: string | null;
  dataSensitivity?: Sensitivity;
  riskTier?: RiskTier;
  riskRationale?: string;
  status?: AssetStatus;
  enforcement?: "enforce" | "observe";
  lastReview?: string | null;
}

export async function createAsset(clientId: string, a: AssetInput): Promise<AiAsset> {
  await ensureSchema();
  const id = randomUUID();
  const r = await getPool().query(
    `INSERT INTO ai_assets (id, client_id, name, ai_tool, kind, vendor, owner_name, department, project,
       data_sensitivity, risk_tier, risk_rationale, status, enforcement, last_review)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
    [
      id, clientId, a.name, a.aiTool, a.kind ?? "assistant", a.vendor ?? "", a.ownerName ?? "", a.department ?? "",
      a.project ?? null, a.dataSensitivity ?? "internal", a.riskTier ?? "limited", a.riskRationale ?? "",
      a.status ?? "approved", a.enforcement ?? "observe", a.lastReview ?? null,
    ]
  );
  return rowToAsset(r.rows[0]);
}

const PATCHABLE: Record<string, string> = {
  name: "name", kind: "kind", vendor: "vendor", ownerName: "owner_name", department: "department",
  project: "project", dataSensitivity: "data_sensitivity", riskTier: "risk_tier",
  riskRationale: "risk_rationale", status: "status", lastReview: "last_review",
};

export async function updateAsset(clientId: string, id: string, patch: Partial<AssetInput>): Promise<AiAsset | null> {
  await ensureSchema();
  const sets: string[] = [];
  const vals: unknown[] = [clientId, id];
  for (const [k, col] of Object.entries(PATCHABLE)) {
    if (k in patch) {
      vals.push((patch as Record<string, unknown>)[k] ?? null);
      sets.push(`${col} = $${vals.length}`);
    }
  }
  if (sets.length === 0) return getAsset(clientId, id);
  const r = await getPool().query(
    `UPDATE ai_assets SET ${sets.join(", ")}, updated_at = now() WHERE client_id = $1 AND id = $2 RETURNING *`,
    vals
  );
  return r.rows[0] ? rowToAsset(r.rows[0]) : null;
}

/**
 * Is the gateway currently forbidden from serving this project? Only Claude
 * traffic passes through the gateway, so only Claude assets are enforceable.
 * An asset with no project suspends ALL gateway traffic for the tenant.
 */
export async function gatewaySuspension(clientId: string, project?: string | null): Promise<AiAsset | null> {
  await ensureSchema();
  const r = await getPool().query(
    `SELECT * FROM ai_assets
      WHERE client_id = $1 AND ai_tool = 'claude' AND status = 'suspended'
        AND (project IS NULL OR project = $2)
      LIMIT 1`,
    [clientId, project ?? null]
  );
  return r.rows[0] ? rowToAsset(r.rows[0]) : null;
}
