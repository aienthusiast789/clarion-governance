import fs from "fs";
import path from "path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { checkClarity } from "../lib/clarity";
import { optimizePrompt } from "../lib/optimizer";
import { routeRequest } from "../lib/router";
import { scanForSensitiveData, FLAG_LABELS } from "../lib/dlp";
import { calculateCost, MODEL_CONFIG, estimateTokens } from "../lib/pricing";
import { addEvent } from "../lib/db";
import { applyPiiGate, textForStorage, PII_BLOCK_REASON } from "../lib/piiGate";
import { PipelineEvent, ModelTier, GovernanceAction } from "../lib/types";
import { randomUUID } from "crypto";
import { resolveOrRegisterAgent } from "../lib/agents";
import { recordGovernanceEvent } from "../lib/governanceEvents";
import { evaluatePolicyEngine } from "../lib/policyEngine";
import { evaluateToolCall } from "../lib/toolGovernor";

/**
 * MCP integration path — for agents built on MCP-native tools (Claude
 * Desktop, Claude Code, Cursor, etc.) rather than a custom HTTP client.
 * Instead of the agent calling a web API, the agent's own orchestration
 * layer calls these tools directly, same governance logic as the
 * /api/check + /api/report HTTP routes (Pattern B), just exposed over
 * stdio instead of HTTP.
 *
 * Load env vars from .env.local manually since this runs standalone,
 * outside the Next.js dev server.
 */
function loadEnvLocal(): void {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf-8").split("\n")) {
    const match = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2];
  }
}
loadEnvLocal();

const server = new McpServer({ name: "agent-governance", version: "0.1.0" });

server.tool(
  "check_clarity",
  "Check whether a user request is too ambiguous to act on safely. Returns whether to ask a clarifying question before proceeding, and what to ask.",
  { prompt: z.string().describe("The user's raw request") },
  async ({ prompt }) => {
    // The clarity check can call a model, so gate the text first.
    const gate = applyPiiGate(prompt);
    if (!gate.allowed) {
      const blocked = { status: "data_blocked", reason: PII_BLOCK_REASON, flags: gate.flags };
      return { content: [{ type: "text", text: JSON.stringify(blocked, null, 2) }] };
    }
    const result = await checkClarity(gate.prompt);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }
);

server.tool(
  "route_model",
  "Decide which model tier (haiku/sonnet/opus) is appropriate for a request, based on its complexity. Returns the tier, model ID, and reasoning.",
  { prompt: z.string().describe("The request to route (ideally already clarified/optimized)") },
  async ({ prompt }) => {
    const { optimized } = optimizePrompt(prompt);
    const decision = routeRequest(optimized);
    return {
      content: [
        { type: "text", text: JSON.stringify({ ...decision, optimizedPrompt: optimized }, null, 2) },
      ],
    };
  }
);

server.tool(
  "evaluate_policy",
  "Evaluate governance policy for an intended action BEFORE taking it — the same decision engine used by the Gateway and Pre-flight HTTP routes, exposed as an MCP tool so MCP-native agents get identical governance rather than being left out of it. Returns ALLOW, BLOCK, or APPROVAL, with the matched rule and reason.",
  {
    agentId: z.string().describe("Identifier for the calling agent"),
    prompt: z.string().describe("The request being evaluated"),
    environment: z.enum(["production", "staging", "development"]).default("production"),
  },
  async ({ agentId, prompt, environment }) => {
    const clientId = "mcp-local";
    const agent = await resolveOrRegisterAgent(clientId, agentId);
    const { optimized } = optimizePrompt(prompt);
    const router = routeRequest(optimized);
    const estimatedCost = calculateCost(router.tier, estimateTokens(prompt), 1024);
    const dlpFlags = scanForSensitiveData(prompt, "prompt");

    const action = {
      traceId: randomUUID(),
      timestamp: new Date().toISOString(),
      actor: clientId,
      agentId,
      environment,
      actionType: "model_call" as const,
      modelId: router.model,
      requestedCost: estimatedCost,
    };
    const result = await evaluatePolicyEngine(action, {
      agentStatus: agent.status,
      dlpFlagCount: dlpFlags.length,
    });

    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }
);

server.tool(
  "evaluate_tool_call",
  "Evaluate an INTENDED tool call BEFORE making it — the same tool-call governance used by /api/tool-call: unauthorized tools are blocked, destructive actions are blocked by default, and arguments are scanned for sensitive data before any decision is made. MCP tools cannot bypass this.",
  {
    agentId: z.string().describe("Identifier for the calling agent"),
    toolId: z.string().describe("Which registered tool this call is for"),
    actionClass: z.enum(["READ", "WRITE", "DELETE", "SEND_EXTERNAL", "CREATE_AGENT"]),
    arguments: z.record(z.string(), z.unknown()).default({}).describe("The arguments the tool would be called with"),
    destination: z.string().optional().describe("Required for SEND_EXTERNAL actions"),
    environment: z.enum(["production", "staging", "development"]).default("production"),
  },
  async ({ agentId, toolId, actionClass, arguments: args, destination, environment }) => {
    const result = await evaluateToolCall(
      { agentId, toolId, actionClass, arguments: args, destination, environment },
      "mcp-local"
    );
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  }
);

server.tool(
  "scan_sensitive_data",
  "Scan text for sensitive data — emails, phone numbers, SSNs, credit card numbers, API keys, AWS keys. Use on both prompts and model responses.",
  {
    text: z.string().describe("Text to scan"),
    location: z.enum(["prompt", "response"]).describe("Whether this text is the input prompt or the model's response"),
  },
  async ({ text, location }) => {
    const flags = scanForSensitiveData(text, location);
    const summary = flags.length === 0
      ? "No sensitive data detected."
      : flags.map((f) => `${FLAG_LABELS[f.category]} x${f.count} (${f.location})`).join(", ");
    return { content: [{ type: "text", text: JSON.stringify({ flags, summary }, null, 2) }] };
  }
);

server.tool(
  "log_usage",
  "Log a completed request to the governance dashboard — records tokens, cost, and DLP flags after the agent has already made its own model call.",
  {
    agentId: z.string().describe("Identifier for the calling agent"),
    tier: z.enum(["haiku", "sonnet", "opus"]).describe("Which model tier was actually used"),
    prompt: z.string(),
    response: z.string(),
    inputTokens: z.number(),
    outputTokens: z.number(),
  },
  async ({ agentId, tier, prompt, response, inputTokens, outputTokens }) => {
    // Phase 1: resolve identity and record a governance event here too —
    // this is the fix for a real gap flagged during analysis: MCP builds
    // its own PipelineEvent inline rather than sharing route logic with
    // Gateway/Pre-flight, so without this it would silently produce no
    // governance_events at all, a real bypass of "same decision engine
    // across every integration" (even though Phase 2's actual Policy
    // Engine doesn't exist yet, the audit trail should already be
    // complete across all three integrations from Phase 1 on).
    const clientId = "mcp-local";
    const traceId = randomUUID();
    const agent = await resolveOrRegisterAgent(clientId, agentId);

    const costUsd = calculateCost(tier as ModelTier, inputTokens, outputTokens);
    const flags = [
      ...scanForSensitiveData(prompt, "prompt"),
      ...scanForSensitiveData(response, "response"),
    ];
    const event: PipelineEvent = {
      id: traceId,
      timestamp: new Date().toISOString(),
      clientId,
      agentId,
      source: "mcp",
      originalPrompt: textForStorage(prompt),
      optimizedPrompt: textForStorage(prompt),
      clarity: { ambiguous: false, reason: "Resolved by calling agent via MCP" },
      router: {
        tier: tier as ModelTier,
        model: MODEL_CONFIG[tier as ModelTier].model,
        reason: "MCP-reported",
        score: 0,
        effort: "medium",
        effortReason: "Not determined by this service — the calling agent made the call itself via MCP",
      },
      response: textForStorage(response),
      inputTokens,
      outputTokens,
      costUsd,
      flags,
      actionFlags: [],
      mocked: false,
      latencyMs: 0,
    };
    await addEvent(event);

    const action: GovernanceAction = {
      traceId,
      timestamp: event.timestamp,
      actor: clientId,
      agentId,
      environment: agent.environment,
      actionType: "model_call",
      modelId: event.router.model,
      requestedCost: costUsd,
    };
    await recordGovernanceEvent({
      traceId,
      clientId,
      agentId,
      eventType: "model_call_completed",
      action,
      decision: "ALLOW",
      findings: { dlpFlagCount: flags.length },
      costUsd,
    });

    return {
      content: [
        { type: "text", text: `Logged. Cost: $${costUsd.toFixed(6)}. Flags: ${flags.length}. View at /dashboard.` },
      ],
    };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("MCP server failed to start:", err);
  process.exit(1);
});
