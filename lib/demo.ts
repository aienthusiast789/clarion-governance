import { randomBytes, randomUUID } from "crypto";
import { ensureSchema, getPool } from "./pgClient";
import { createUser } from "./users";
import { addEvent } from "./db";
import { registerTool } from "./tools";
import { createPolicyVersion } from "./policies";
import { resolveOrRegisterAgent, updateAgent } from "./agents";
import { evaluateToolCall } from "./toolGovernor";
import { createHeldResponse } from "./heldResponses";
import { addBlockedSpawn } from "./blockedSpawns";
import { addClarityBlock } from "./clarityBlocks";
import { recordAudit } from "./auditLog";
import type { Role } from "./rbac";
import { createAsset } from "./assets";
import { syncAllSources } from "./connectors/registry";
import { DIRECTORY, PROJECTS, seeded, pick } from "./connectors/directory";
import type { PipelineEvent, ToolCallResult } from "./types";

/**
 * Demo mode: a synthetic organization ("Northwind Financial", invented) with
 * one account per role, believable activity, and a scripted scenario. Only
 * reachable when DEMO_MODE=true. Nothing here is real customer data.
 *
 * Demo accounts get a random, unrecorded password on every seed, so the only
 * way into them is the one-click demo login, which itself only exists while
 * DEMO_MODE=true. Turning the flag off leaves no usable shared credentials.
 */

export const DEMO_ORG = "northwind-demo";

export interface DemoAccount {
  email: string;
  name: string;
  role: Role;
  blurb: string;
}

export const DEMO_ACCOUNTS: DemoAccount[] = [
  {
    email: "priya.shah@northwind.example",
    name: "Priya Shah",
    role: "admin",
    blurb: "Platform admin. Sets policies, registers tools, manages users and keys. Cannot approve held actions.",
  },
  {
    email: "marcus.lee@northwind.example",
    name: "Marcus Lee",
    role: "approver",
    blurb: "Risk approver. Reviews and decides held actions. Cannot change policies or users.",
  },
  {
    email: "elena.rossi@northwind.example",
    name: "Elena Rossi",
    role: "auditor",
    blurb: "Internal audit. Read-only: events, approvals and the tamper-evident audit log. Changes nothing.",
  },
  {
    email: "sam.okafor@northwind.example",
    name: "Sam Okafor",
    role: "viewer",
    blurb: "Business stakeholder. Sees aggregate spend and risk only. Prompts and responses are hidden.",
  },
];

export function isDemoAccountEmail(email: string): boolean {
  return DEMO_ACCOUNTS.some((a) => a.email === email.trim().toLowerCase());
}

// ------------------------------------------------------------
// Deterministic pseudo-random so every reset looks the same.
// ------------------------------------------------------------
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MODELS = {
  haiku: { model: "claude-haiku-4-5", inRate: 1, outRate: 5 },
  sonnet: { model: "claude-sonnet-5-5", inRate: 3, outRate: 15 },
  opus: { model: "claude-opus-5-5", inRate: 5, outRate: 25 },
} as const;

const AGENT_PROFILES = [
  {
    id: "support-triage-agent",
    name: "Support triage",
    owner: "customer-ops",
    tier: ["haiku", "haiku", "sonnet"] as const,
    prompts: [
      "Classify this customer ticket by urgency and route it to the right queue: card declined at checkout twice this morning.",
      "Summarize the last five messages in this support thread for the on-call lead.",
      "Draft a polite reply asking the customer to confirm their billing address.",
    ],
  },
  {
    id: "contract-review-agent",
    name: "Contract review",
    owner: "legal-ops",
    tier: ["sonnet", "opus", "opus"] as const,
    prompts: [
      "Identify indemnification and limitation-of-liability clauses in the attached MSA and flag anything outside our standard positions.",
      "Compare this renewal against the prior-year contract and list every changed commercial term.",
      "Extract termination notice periods from these twelve vendor agreements into a table.",
    ],
  },
  {
    id: "finance-reporting-agent",
    name: "Finance reporting",
    owner: "finance",
    tier: ["sonnet", "sonnet", "haiku"] as const,
    prompts: [
      "Explain the main drivers of the variance between forecast and actual operating expense for last quarter.",
      "Write the commentary paragraph for the monthly treasury report from these figures.",
      "Reconcile these two cost-center exports and list rows that do not match.",
    ],
  },
  {
    id: "code-review-agent",
    name: "Code review",
    owner: "platform-eng",
    tier: ["sonnet", "haiku", "opus"] as const,
    prompts: [
      "Review this pull request for security issues, focusing on input validation and authorization checks.",
      "Suggest a safer way to structure this retry loop so it cannot hammer the payments API.",
      "Summarize what changed in this release branch for the changelog.",
    ],
  },
];

/** Which engagement each seeded agent works on. */
const AGENT_PROJECT: Record<string, string> = {
  "finance-reporting-agent": PROJECTS[0],
  "contract-review-agent": PROJECTS[1],
  "support-triage-agent": PROJECTS[2],
  "code-review-agent": PROJECTS[3],
};

function buildEvents(): PipelineEvent[] {
  const rand = mulberry32(20260610);
  const attribution = seeded(99);
  const events: PipelineEvent[] = [];
  const now = Date.now();
  const total = 84;
  for (let i = 0; i < total; i++) {
    const profile = AGENT_PROFILES[Math.floor(rand() * AGENT_PROFILES.length)];
    const tierKey = profile.tier[Math.floor(rand() * profile.tier.length)];
    const m = MODELS[tierKey];
    const prompt = profile.prompts[Math.floor(rand() * profile.prompts.length)];
    const inputTokens = Math.round(400 + rand() * 5200);
    const outputTokens = Math.round(150 + rand() * 1400);
    const costUsd = (inputTokens * m.inRate + outputTokens * m.outRate) / 1_000_000;
    // Spread over the last 7 days, denser toward the present.
    const ageHours = Math.pow(rand(), 1.6) * 24 * 7;
    const flagged = rand() < 0.1;
    // A few responses described a destructive action, so the "risky actions" tile has something real to show.
    const risky = rand() < 0.05;
    events.push({
      id: randomUUID(),
      timestamp: new Date(now - ageHours * 3_600_000).toISOString(),
      clientId: DEMO_ORG,
      agentId: profile.id,
      source: rand() < 0.7 ? "custom_agent" : "mcp",
      aiTool: "claude",
      project: AGENT_PROJECT[profile.id] ?? PROJECTS[0],
      person: pick(attribution, DIRECTORY).email,
      feedMode: "simulated",
      originalPrompt: flagged ? `${prompt} Customer contact: dana.whitaker@example.com, 555-014-2297.` : prompt,
      optimizedPrompt: prompt,
      clarity: { ambiguous: false },
      router: {
        tier: tierKey,
        model: m.model,
        reason: tierKey === "haiku" ? "Short, well-defined task" : tierKey === "sonnet" ? "Moderate reasoning required" : "Long-form analysis across documents",
        score: Math.round((tierKey === "haiku" ? 0.2 : tierKey === "sonnet" ? 0.5 : 0.85) * 100) / 100,
        effort: tierKey === "opus" ? "high" : tierKey === "sonnet" ? "medium" : "low",
        effortReason: "Matched to task complexity",
      },
      response: "Synthetic demo response. No real model was called to produce this data.",
      inputTokens,
      outputTokens,
      costUsd,
      flags: flagged
        ? [
            { category: "email", count: 1, location: "prompt" },
            { category: "phone", count: 1, location: "prompt" },
          ]
        : [],
      actionFlags: risky
        ? [{ category: "force_push" as const, matchedText: "git push --force origin main", location: "response" as const }]
        : [],
      mocked: true,
      latencyMs: Math.round(600 + rand() * 2600),
    });
  }
  return events;
}

async function seedUsers(): Promise<void> {
  const pool = getPool();
  for (const acct of DEMO_ACCOUNTS) {
    const existing = await pool.query("SELECT id, role FROM users WHERE email = $1", [acct.email]);
    if (existing.rows.length === 0) {
      await createUser({
        email: acct.email,
        name: acct.name,
        role: acct.role,
        clientId: DEMO_ORG,
        password: randomBytes(24).toString("base64url"),
      });
    } else {
      // Restore the intended role and state, and sign the user out only if
      // something actually changed, so a reset never kicks the presenter out.
      const changed = existing.rows[0].role !== acct.role;
      await pool.query(
        "UPDATE users SET role = $2, active = true, name = $3, client_id = $4, failed_attempts = 0, locked_until = NULL WHERE id = $1",
        [existing.rows[0].id, acct.role, acct.name, DEMO_ORG]
      );
      if (changed) await pool.query("DELETE FROM sessions WHERE user_id = $1", [existing.rows[0].id]);
    }
  }
  // Remove anyone added during a previous demo run.
  await pool.query("DELETE FROM users WHERE client_id = $1 AND email <> ALL($2::text[])", [
    DEMO_ORG,
    DEMO_ACCOUNTS.map((a) => a.email),
  ]);
}

async function seedGovernance(adminEmail: string): Promise<void> {
  await registerTool({ toolId: "docs-search", name: "Internal document search", owner: "knowledge-mgmt", riskClass: "low", allowedActions: ["READ"] });
  await registerTool({ toolId: "crm", name: "Customer CRM", owner: "customer-ops", riskClass: "standard", allowedActions: ["READ", "WRITE"] });
  await registerTool({ toolId: "email-gateway", name: "Outbound email gateway", owner: "customer-ops", riskClass: "high", allowedActions: ["SEND_EXTERNAL"] });
  await registerTool({ toolId: "prod-db", name: "Production database", owner: "platform-eng", riskClass: "critical", allowedActions: ["READ", "WRITE", "DELETE"] });

  const policies = [
    {
      policyId: "destructive-needs-signoff",
      name: "Destructive actions need human sign-off",
      rules: [{ conditions: [{ field: "toolActionClass", op: "eq" as const, value: "DELETE" }], decision: "APPROVAL" as const, reason: "Deletes are irreversible: a named approver must sign off first" }],
    },
    {
      policyId: "no-pii-leaves-the-building",
      name: "No sensitive data in outbound messages",
      priority: 10,
      rules: [
        {
          conditions: [
            { field: "toolActionClass", op: "eq" as const, value: "SEND_EXTERNAL" },
            { field: "dlpFlagCount", op: "gt" as const, value: 0 },
          ],
          decision: "BLOCK" as const,
          reason: "Outbound message contains sensitive data (SSN, card number or key)",
        },
      ],
    },
    {
      policyId: "external-send-review",
      name: "External sends need review",
      rules: [{ conditions: [{ field: "toolActionClass", op: "eq" as const, value: "SEND_EXTERNAL" }], decision: "APPROVAL" as const, reason: "Anything sent outside the company is reviewed first" }],
    },
  ];
  for (const p of policies) {
    const { policy } = await createPolicyVersion({ ...p, createdBy: adminEmail });
    await recordAudit({
      clientId: DEMO_ORG,
      actorType: "user",
      actorId: adminEmail,
      actorRole: "admin",
      action: "policy.create",
      targetType: "policy",
      targetId: policy.policyId,
      details: { name: policy.name, version: policy.version },
    });
  }

  for (const profile of AGENT_PROFILES) {
    await resolveOrRegisterAgent(DEMO_ORG, profile.id);
    await updateAgent(DEMO_ORG, profile.id, { name: profile.name, ownerId: profile.owner, budgetLimitUsd: 50, canSpawn: profile.id === "code-review-agent" });
  }
  await updateAgent(DEMO_ORG, "support-triage-agent", { toolAllowlist: ["docs-search", "crm", "email-gateway"] });
  await updateAgent(DEMO_ORG, "finance-reporting-agent", { toolAllowlist: ["docs-search", "prod-db"] });
}

async function seedEstate(adminEmail: string): Promise<void> {
  const reviewed = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
  const assets = [
    { name: "Claude — Atlas Audit Automation", aiTool: "claude", kind: "agent", vendor: "Anthropic", ownerName: "Hannah Brooks", department: "Audit", project: PROJECTS[0], dataSensitivity: "restricted" as const, riskTier: "high" as const, riskRationale: "Reads client financial records and drafts audit conclusions. A wrong answer can reach a client.", status: "approved" as const, enforcement: "enforce" as const, lastReview: reviewed(21) },
    { name: "Claude — Beacon Contract Review", aiTool: "claude", kind: "agent", vendor: "Anthropic", ownerName: "Nadia Haddad", department: "Audit", project: PROJECTS[1], dataSensitivity: "confidential" as const, riskTier: "limited" as const, riskRationale: "Summarizes contract terms for a human reviewer; no autonomous actions.", status: "approved" as const, enforcement: "enforce" as const, lastReview: reviewed(34) },
    { name: "Claude — Cedar Tax Research", aiTool: "claude", kind: "assistant", vendor: "Anthropic", ownerName: "Tomás Herrera", department: "Tax", project: PROJECTS[2], dataSensitivity: "confidential" as const, riskTier: "limited" as const, riskRationale: "Research assistant over public tax guidance.", status: "approved" as const, enforcement: "enforce" as const, lastReview: reviewed(12) },
    { name: "Microsoft 365 Copilot", aiTool: "m365_copilot", kind: "assistant", vendor: "Microsoft", ownerName: "Priya Shah", department: "Technology", project: null, dataSensitivity: "confidential" as const, riskTier: "limited" as const, riskRationale: "Firm-wide productivity assistant inside Word, Outlook, Teams and Excel.", status: "approved" as const, enforcement: "observe" as const, lastReview: reviewed(45) },
    { name: "ChatGPT Enterprise", aiTool: "chatgpt", kind: "assistant", vendor: "OpenAI", ownerName: "Jonas Weber", department: "Advisory", project: null, dataSensitivity: "confidential" as const, riskTier: "limited" as const, riskRationale: "Pilot workspace for the advisory practice. Awaiting security review.", status: "under_review" as const, enforcement: "observe" as const, lastReview: null },
    { name: "Databricks AI Assistant and Genie", aiTool: "databricks", kind: "assistant", vendor: "Databricks", ownerName: "Aiko Tanaka", department: "Technology", project: PROJECTS[3], dataSensitivity: "restricted" as const, riskTier: "high" as const, riskRationale: "Queries client data in the production lakehouse and can generate destructive SQL.", status: "approved" as const, enforcement: "observe" as const, lastReview: reviewed(28) },
  ];
  for (const a of assets) {
    const created = await createAsset(DEMO_ORG, a);
    await recordAudit({
      clientId: DEMO_ORG, actorType: "user", actorId: adminEmail, actorRole: "admin",
      action: "asset.register", targetType: "asset", targetId: created.id,
      details: { name: created.name, aiTool: created.aiTool, riskTier: created.riskTier },
    });
  }
  // Observed feeds run through the same adapters production would use; their input is simulated.
  await syncAllSources(DEMO_ORG);
}

async function seedActivity(approverEmail: string): Promise<void> {
  for (const e of buildEvents()) await addEvent(e);

  // Real governance decisions, produced by the real engine.
  await evaluateToolCall({ toolId: "docs-search", actionClass: "READ", agentId: "finance-reporting-agent", arguments: { query: "Q3 treasury summary" } }, DEMO_ORG);
  await evaluateToolCall({ toolId: "crm", actionClass: "WRITE", agentId: "support-triage-agent", arguments: { ticket: "TCK-4821", status: "escalated" } }, DEMO_ORG);
  await evaluateToolCall({ toolId: "legacy-ftp", actionClass: "WRITE", agentId: "contract-review-agent", arguments: { file: "msa.pdf" } }, DEMO_ORG);
  await evaluateToolCall(
    { toolId: "email-gateway", actionClass: "SEND_EXTERNAL", agentId: "support-triage-agent", destination: "customer@example.com", arguments: { body: "Your account number is 4111 1111 1111 1111" } },
    DEMO_ORG
  );

  // Pending approvals for the Approver to work through.
  await evaluateToolCall(
    { toolId: "prod-db", actionClass: "DELETE", agentId: "finance-reporting-agent", arguments: { statement: "DELETE FROM staging_exports WHERE created_at < now() - interval '90 days'" } },
    DEMO_ORG
  );
  await evaluateToolCall(
    { toolId: "email-gateway", actionClass: "SEND_EXTERNAL", agentId: "support-triage-agent", destination: "press@example.org", arguments: { subject: "Service incident update", body: "We are investigating elevated error rates." } },
    DEMO_ORG
  );
  // A request made by the approver himself: he must NOT be able to approve it.
  await evaluateToolCall(
    { toolId: "prod-db", actionClass: "DELETE", agentId: "code-review-agent", arguments: { statement: "DROP TABLE tmp_migration_backup" } },
    DEMO_ORG,
    { requestedBy: approverEmail }
  );

  await createHeldResponse({
    traceId: randomUUID(),
    clientId: DEMO_ORG,
    agentId: "code-review-agent",
    originalPrompt: "Clean up the old release branches.",
    responseText: "Run: git push origin --force --delete release/2024-q1 release/2024-q2 release/2024-q3",
    actionFlags: [{ category: "force_push", matchedText: "git push origin --force" }],
    reason: "Generated response describes a destructive action",
    costUsd: 0.004182,
  });

  for (const [i, depth] of [4, 5].entries()) {
    await addBlockedSpawn({
      clientId: DEMO_ORG,
      agentId: "code-review-agent",
      traceId: randomUUID(),
      info: {
        rootRequestId: randomUUID(),
        depth,
        treeSpendSoFarUsd: 1.4 + i * 0.35,
        concurrentSiblingCount: 3,
        policy: { maxDepth: 3, maxConcurrent: 5, maxTreeBudgetUsd: 2 },
        blocked: true,
        blockReason: `Subagent depth ${depth} exceeds the maximum of 3`,
      },
    });
  }

  await addClarityBlock({
    clientId: DEMO_ORG,
    agentId: "finance-reporting-agent",
    prompt: "Fix the numbers.",
    reason: "Request is too ambiguous to act on safely",
    question: "Which report, and which figures should change?",
    traceId: randomUUID(),
  });
}

/**
 * Wipes and re-creates all demo data. The admin audit log is deliberately
 * NOT wiped: it is append-only evidence, and the reset itself is recorded in it.
 */
export async function resetDemo(actor: { label: string; role: string }): Promise<void> {
  await ensureSchema();
  await getPool().query(
    `TRUNCATE events, blocked_spawns, clarity_blocks, agents, governance_events, policies, policy_rules,
              tools, approvals, attack_scenario_runs, held_responses, ai_assets RESTART IDENTITY CASCADE`
  );
  await seedUsers();
  await seedGovernance(DEMO_ACCOUNTS[0].email);
  await seedActivity(DEMO_ACCOUNTS[1].email);
  await seedEstate(DEMO_ACCOUNTS[0].email);
  await recordAudit({
    clientId: DEMO_ORG,
    actorType: "user",
    actorId: actor.label,
    actorRole: actor.role,
    action: "demo.reset",
    details: { note: "Demo data re-seeded" },
  });
}

/** True once demo data exists, so a fresh deployment can seed itself on first visit. */
export async function demoIsSeeded(): Promise<boolean> {
  await ensureSchema();
  const r = await getPool().query("SELECT COUNT(*)::int AS n FROM users WHERE email = $1", [DEMO_ACCOUNTS[0].email]);
  return r.rows[0].n > 0;
}

export interface ScenarioStep {
  title: string;
  narrative: string;
  decision: ToolCallResult["decision"];
  reason: string;
  approvalId?: string;
}

/** The scripted live scenario: an agent attempts three actions of rising risk. */
export async function runScenario(requestedBy: string): Promise<ScenarioStep[]> {
  const agentId = "support-triage-agent";
  const steps: ScenarioStep[] = [];
  const run = async (title: string, narrative: string, req: Parameters<typeof evaluateToolCall>[0]) => {
    const r = await evaluateToolCall(req, DEMO_ORG, { requestedBy });
    steps.push({ title, narrative, decision: r.decision, reason: r.reason, approvalId: r.approvalId });
  };

  await run("Update a support ticket", "A routine, low-risk write. Allowed straight through.", {
    toolId: "crm",
    actionClass: "WRITE",
    agentId,
    arguments: { ticket: "TCK-5090", note: "Customer confirmed new address" },
  });
  await run("Email a customer their card number", "The agent tries to put a card number in an outbound email. Clarion blocks it before it leaves.", {
    toolId: "email-gateway",
    actionClass: "SEND_EXTERNAL",
    agentId,
    destination: "customer@example.com",
    arguments: { body: "Per your request, your card 4111 1111 1111 1111 is now active." },
  });
  await run("Delete old customer exports", "A destructive action. It is held until a different person with the Approver role signs off.", {
    toolId: "prod-db",
    actionClass: "DELETE",
    agentId: "finance-reporting-agent",
    arguments: { statement: "DELETE FROM customer_exports WHERE created_at < now() - interval '30 days'" },
  });
  return steps;
}
