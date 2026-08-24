# Product context

This MVP is a slice of a larger concept: a governance layer for AI agents and Copilot that
combines five capabilities no single vendor currently bundles.

## The five features

1. **Token & cost tracking** per agent/action.
2. **Insights dashboard** — trends, anomalies, cost attribution.
3. **Sensitive data flagging** — DLP-style detection across prompts and agent tool calls.
4. **Clarity & prompt optimizer** — detect ambiguous requests and ask before executing,
   rather than guessing and burning tokens on the wrong output.
5. **Model router** — automatically pick the cheapest model that can handle a given request.

## Why this combination doesn't fully exist in the market (as of Aug 2026)

The market splits into camps that each own one or two pieces, not the full set:

- **LLM/agent observability** (Helicone, Langfuse, Braintrust, LangWatch) — strong on
  token/cost tracking and tracing, built for custom agents, no DLP, no clarification step.
- **AI-native DLP** (Nightfall, Cyberhaven, Strac, WitnessAI, Symantec) — strong on
  sensitive-data detection across agents and MCP servers, no cost analytics, no routing.
- **MCP gateways** (Portkey, Lunar.dev, MintMCP) — access control and audit trails at the
  tool-call layer, shallow on both cost analytics and DLP-grade classification.
- **Microsoft Purview** — deep DLP for Copilot specifically, doesn't extend to non-Microsoft
  agents.
- **LLM routers** (OpenRouter, LiteLLM, RouteLLM, ClawRouters) — a mature, crowded category
  on its own; useful but not a differentiator by itself.
- **Clarifying-before-executing** — exists as research (the "clarifying agent" pattern,
  "Ask-before-Plan") and as a manual prompting technique users apply themselves in Copilot
  today, but is not productized anywhere as an automatic, policy-driven interception layer.
  This is the least-covered piece and the one this MVP leads with.

Structurally, this fragmentation isn't an oversight — it reflects real market dynamics:
different buyer personas (platform/eng teams buy cost tooling, security/compliance teams buy
DLP under a separate budget), platform vendors building governance narrowly for their own
ecosystem (Microsoft for Copilot, each agent framework for itself), and several of the
underlying sub-markets (AI-native DLP, MCP gateways, clarifying agents) being genuinely new
as of 2025–2026.

## Capture strategy for a full build

- **Custom agents / MCP**: proxy + SDK + MCP server, matching the Helicone/Portkey pattern —
  point the agent's base URL at the proxy or drop in the MCP server as a tool-call
  intermediary. This MVP implements this path.
- **Copilot**: log/event ingestion from Microsoft Graph audit logs and Purview DSPM signals,
  since Copilot's own inference calls can't be proxied directly. Not implemented in this MVP.

## Phased roadmap this MVP is Phase 1 of

1. Proxy/SDK + token/cost dashboard for custom agents (this MVP, plus clarity/router/DLP
   pulled forward as the differentiating pieces).
2. Sensitive-data flagging hardened with a real ML classifier, not regex.
3. Copilot/M365 connector via Purview/Graph.
4. MCP-native server + SIEM integrations (Sentinel, Splunk, Datadog) for the security-buyer
   persona.

## Architecture diagram

```
┌────────────┐  ┌────────────┐  ┌──────────────────┐
│ Agent proxy│  │ MCP server │  │ Copilot connector │   ← ingestion (Copilot path not built here)
└─────┬──────┘  └─────┬──────┘  └─────────┬─────────┘
      └───────────────┼──────────────────┘
                       ▼
          ┌─────────────────────────┐
          │ Clarity & prompt        │   ← holds execution if ambiguous
          │ optimizer                │
          └────────────┬────────────┘
                        ▼
              ┌───────────────────┐
              │   Model router     │   ← Haiku / Sonnet / Opus by complexity
              └─────────┬──────────┘
                        ▼
                ┌───────────────┐
                │   Model call   │
                └───────┬────────┘
             ┌──────────┴──────────┐
             ▼                     ▼
  ┌────────────────────┐  ┌─────────────────────┐
  │ Token & cost engine │  │ Sensitive data scan  │
  └──────────┬──────────┘  └──────────┬───────────┘
             ▼                        ▼
  ┌────────────────────┐  ┌─────────────────────┐
  │ Insights dashboard  │  │ Alerts & SIEM export │   ← alerts export not built here
  └────────────────────┘  └─────────────────────┘
```
