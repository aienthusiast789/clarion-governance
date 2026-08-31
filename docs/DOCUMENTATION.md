# Documentation

A governance layer for AI agents and Copilot: every request is checked for ambiguity,
routed to the cheapest capable model, scanned for sensitive data, priced, and logged —
before and after the model call.

This document covers what the MVP does, how it's built, and who it's for. For the
competitive research and market reasoning behind why this product shape was chosen, see
[`product-context.md`](./product-context.md).

---

## 1. Feature overview

| # | Feature | What it does | Where it lives |
|---|---------|---------------|-----------------|
| 1 | **Clarity check** | Detects ambiguous requests and asks a clarifying question *before* any tokens are spent, instead of guessing | `lib/clarity.ts` |
| 2 | **Prompt optimizer** | Cleans up and structurally improves a request for free, on every call | `lib/optimizer.ts` |
| 3 | **Model router** | Picks Haiku / Sonnet / Opus automatically based on request complexity, with a transparent, logged reason | `lib/router.ts` |
| 4 | **Token & cost tracking** | Real (or estimated) token counts, priced against current per-model rates, attributed per agent/client | `lib/pricing.ts`, `lib/db.ts` |
| 4b | **Prompt caching** | Optional `referenceContent` (a knowledge base, policy doc, few-shot set) gets cached if it clears Anthropic's 1,024-token minimum — checked automatically, not assumed | `lib/cacheAdvisor.ts`, `lib/claude.ts` |
| 4c | **Cache savings calculator** | Projects cost with vs. without caching for any batch shape, verified against a third-party worked example | `components/CacheCalculator.tsx` |
| 4d | **Effort-level routing** | Picks an effort level (low/medium/high/xhigh/max) alongside model tier — a second cost lever independent of which model is used | `lib/router.ts` |
| 4e | **Destructive-action scanning** | Flags irreversible/high-blast-radius actions (rm -rf, force-push, DROP TABLE) in responses, parallel to but distinct from DLP | `lib/actionSafety.ts` |
| 4f | **Subagent spawn governance** | Enforces depth/concurrency/budget caps on subagent trees, blocking a spawn before any tokens are spent | `lib/subagentGovernor.ts` |
| 5 | **Sensitive data scanning (DLP)** | Flags PII, secrets, and credentials in both the prompt and the model's response | `lib/dlp.ts` |
| 6 | **Insights dashboard** | Aggregate cost, token, and risk trends across all logged requests | `app/dashboard/page.tsx` |
| 7 | **Action pricing reference** | 37 real-world usage patterns across Copilot/Claude Code/Cowork/Claude.ai, priced and credited | `lib/actionPricing.ts`, `app/pricing/page.tsx` |
| 8 | **Prompt quality guide** | 10 good-vs-bad prompt pairs with the exact clarifying questions the clarity stage should ask | `lib/promptExamples.ts`, `app/examples/page.tsx` |
| 9 | **API key authentication** | Scopes every request and every logged event to an authenticated client | `lib/auth.ts` |
| 10 | **Four integration patterns** | Gateway, pre-flight check, MCP server, and a Copilot log connector — see §4 | `app/api/*`, `mcp/server.ts`, `lib/connectors/` |

Every feature above is real, working code — not a mockup. The one deliberate exception is
the Copilot connector, which runs on realistic mock data by default because it needs an
actual Microsoft 365 tenant to hit live (see §4.4).

---

## 2. Architecture

### 2.1 Pipeline

Every request that goes through Pattern A (the gateway) moves through six stages in order:

```
Ingest → Clarity check → Prompt optimizer → Model router → Model call → Token/cost + DLP scan → Log
```

1. **Ingest** — a request arrives with an `agentId`, a `source` (custom agent / MCP / Copilot),
   and a raw `prompt`.
2. **Clarity check** — a hybrid heuristic + LLM-judge stage. Obvious cases (too short, vague
   pronoun references like "fix it", or clearly long and specific requests) are resolved by
   free rule-based logic. Only genuinely borderline requests spend an API call on a
   Haiku-based judge. If a request is ambiguous, **the pipeline stops here** — no model call,
   no tokens spent — and returns a clarifying question instead.
3. **Prompt optimizer** — free, deterministic structural cleanup (whitespace, light framing)
   applied to every request that passes the clarity check.
4. **Model router** — a transparent, rule-based complexity scorer picks Haiku (cheap), Sonnet
   (balanced), or Opus (complex), based on length, code signals, and keyword patterns. Every
   decision logs its numeric score and its reasoning — no black box.
5. **Model call** — a real Anthropic API call if `ANTHROPIC_API_KEY` is set, otherwise a
   deterministic mock so the whole pipeline is demoable with zero configuration.
6. **Token/cost + DLP scan** — real (or estimated) token counts are priced against current
   per-model rates; the prompt *and* the response are both scanned for sensitive data,
   because sensitive information can appear in what the model generates, not just what the
   user typed.

Every completed event is written to the event store and immediately visible on the
dashboard.

### 2.2 Tech stack

- **Next.js 15 (App Router) + TypeScript** — single repo, API routes and UI in the same
  codebase, deployable on Vercel with zero external services required in mock mode.
- **Tailwind CSS** — styling, with a custom dark "console" theme (see `tailwind.config.ts`)
  chosen deliberately to read as an infra/ops tool rather than a consumer app.
- **Recharts** — the cost-by-tier chart on the dashboard.
- **`@modelcontextprotocol/sdk`** — the standalone MCP server.
- **No database server** — events persist to a flat JSON file (`lib/db.ts`). This is an
  intentional MVP simplification: swap the three functions in that file for Postgres or
  ClickHouse and nothing else in the app changes.

### 2.3 Project structure

```
app/
  page.tsx                    Landing page with the pipeline overview
  playground/page.tsx         Interactive tester — send a request, watch it move through the pipeline
  dashboard/page.tsx          Aggregate insights: cost, tokens, flags, requests by agent
  pricing/page.tsx            37-action pricing reference table
  examples/page.tsx           Good vs. bad prompt pairs with clarifying questions
  integrations/page.tsx       All four integration patterns, with copy-pasteable code
  api/
    process/route.ts          Pattern A — the gateway endpoint
    check/route.ts            Pattern B step 1 — pre-flight decision, no model call
    report/route.ts           Pattern B step 2 — client reports back for logging
    events/route.ts           Feeds the dashboard
    connectors/copilot/route.ts   Triggers a Copilot log sync

lib/
  types.ts                    Shared types for the whole pipeline
  clarity.ts                  Ambiguity detection (heuristic + LLM judge)
  optimizer.ts                Prompt cleanup
  router.ts                   Model tier selection
  claude.ts                   Anthropic API wrapper with automatic mock fallback
  mock.ts                     Deterministic mock completions
  pricing.ts                  Per-model rates and cost calculator
  dlp.ts                      Sensitive-data pattern matching
  db.ts                       Event storage (JSON file)
  auth.ts                     API key authentication
  actionPricing.ts            The 37-action reference table
  promptExamples.ts           Good/bad prompt pairs
  connectors/copilotConnector.ts   Copilot log ingestion + normalization

mcp/
  server.ts                   Standalone MCP server (four tools, stdio transport)

docs/
  product-context.md          Competitive research and market reasoning
  DOCUMENTATION.md            This file
```

### 2.4 Data model

Every logged event — regardless of which integration pattern produced it — has the same
shape (`PipelineEvent` in `lib/types.ts`):

```typescript
{
  id, timestamp, clientId, agentId, source,       // who / when / via what
  originalPrompt, optimizedPrompt,                 // what was asked
  clarity, router,                                 // governance decisions + reasoning
  response, inputTokens, outputTokens, costUsd,     // what happened + what it cost
  flags,                                            // sensitive data found, if any
  mocked, latencyMs                                 // provenance
}
```

This unification is deliberate: the dashboard, the events API, and the DLP/cost logic don't
know or care whether an event came from the gateway, a pre-flight-reported client call, an
MCP tool call, or an ingested Copilot log. One data model, four ways to fill it.

---

## 3. Architecture diagrams

The system is best understood as two layers: the **governance pipeline** (§2.1) that every
request passes through, and the **integration surface** (§4) — the different ways a
client's traffic actually reaches that pipeline.

```
                    ┌─────────────┐  ┌────────────┐  ┌───────────────────┐
                    │ Agent proxy │  │ MCP server │  │ Copilot connector  │
                    │  (Pattern A)│  │            │  │  (log ingestion)   │
                    └──────┬──────┘  └─────┬──────┘  └─────────┬─────────┘
                           └───────────────┼───────────────────┘
                                           ▼
                          ┌────────────────────────────┐
                          │  Clarity & prompt optimizer  │  ← holds execution if ambiguous
                          └───────────────┬─────────────┘
                                          ▼
                              ┌─────────────────────┐
                              │     Model router      │  ← Haiku / Sonnet / Opus by complexity
                              └──────────┬────────────┘
                                         ▼
                                 ┌───────────────┐
                                 │   Model call   │
                                 └───────┬────────┘
                             ┌───────────┴───────────┐
                             ▼                        ▼
                  ┌────────────────────┐   ┌──────────────────────┐
                  │ Token & cost engine │   │ Sensitive data scan   │
                  └──────────┬──────────┘   └───────────┬───────────┘
                             ▼                          ▼
                  ┌────────────────────┐   ┌──────────────────────┐
                  │  Insights dashboard │   │  Flagged events table │
                  └────────────────────┘   └──────────────────────┘
```

Pattern B (pre-flight) is a variant of this same flow, split across two calls instead of
one: `/api/check` runs clarity + optimizer + router only and returns a decision; the
client's own infrastructure makes the actual model call; `/api/report` then runs the
cost/DLP/logging half of the pipeline on what the client reports back.

---

## 4. Integration patterns

Four ways a client's AI traffic actually reaches this governance layer, in order of how
much the client's own infrastructure is involved:

### 4.1 Pattern A — gateway (`/api/process`)
The client sends a raw prompt; this service does everything and returns the finished
answer. One line of code to integrate (swap the URL the agent calls). The trade-off: the
client's AI traffic flows through this service, which regulated industries often won't
accept.

### 4.2 Pattern B — pre-flight check (`/api/check` + `/api/report`)
The client keeps making their own model calls with their own API key. Step 1: ask
`/api/check` whether to proceed and which model tier to use. Step 2: after calling their
own model, report back to `/api/report` for cost calculation, DLP scanning, and logging.
Their model traffic never leaves their own infrastructure — this is the pattern
security-conscious enterprise clients actually want, at the cost of more integration work.

### 4.3 MCP server (`mcp/server.ts`)
For agents built on MCP-native tools (Claude Desktop, Claude Code, Cursor). The agent's own
orchestration layer calls governance logic directly as tools, over stdio, with no HTTP and
no API key — the trust boundary is the local machine. Exposes four tools:
`check_clarity`, `route_model`, `scan_sensitive_data`, `log_usage`.

### 4.4 Copilot connector (`lib/connectors/copilotConnector.ts`)
Microsoft controls Copilot's inference pipeline end to end — it can't be proxied or
intercepted the way Patterns A and B intercept custom agents. The only way in is log
ingestion: pull interaction records after the fact (via Microsoft Graph / Purview Audit in
a real deployment) and normalize them into the same event shape as everything else. Runs on
realistic mock data by default; the normalization and event-logging logic is fully real and
tested, only the live Graph API call is stubbed pending real tenant credentials.

**Choosing a pattern:**

| Client situation | Pattern |
|---|---|
| Fast integration, no data-residency concerns | A — gateway |
| Regulated industry, can't route AI traffic externally | B — pre-flight check |
| Already building on Claude Desktop / Claude Code / Cursor | MCP server |
| Using Microsoft 365 Copilot | Copilot connector |

---

## 5. Use cases

### 5.1 By platform (what the action-pricing table and prompt-examples library cover)

- **Microsoft 365 Copilot** — email rewriting/summarizing, inbox triage, meeting summaries
  and action items, Excel formula generation and data analysis, PowerPoint deck generation,
  Word document drafting, cross-app knowledge search, Copilot Studio test-case generation.
- **Claude Code** — feature implementation, bug fixes, module refactors, multi-repo
  refactors, codebase audits, security review passes, documentation generation, dependency
  upgrades, TDD loops, multi-agent orchestration.
- **Claude Cowork** — file organization, report generation from notes, data extraction from
  images, spreadsheet analysis, presentation drafting, scheduled weekly/daily briefings,
  research combining local files and the web.
- **Claude.ai chat** — general Q&A, long-document analysis, creative writing, image
  analysis, translation, strategic reasoning.

### 5.2 By persona (who actually uses each feature)

- **A developer wiring up a new agent** uses the **Playground** to understand what the
  pipeline will do to their requests before integrating, and the **Integrations** page to
  pick a pattern and copy the exact code.
- **A platform/FinOps team** uses the **Dashboard** and **Pricing reference** to understand
  and forecast AI spend across every agent and team, broken down by model tier.
- **A security/compliance team** uses the **flagged events** view and DLP scanning to audit
  what sensitive data agents are touching, across both custom agents and (via the connector)
  Copilot.
- **A product/UX person designing prompts** uses the **Prompt examples** page as a style
  guide for what "good" looks like, and to understand exactly what the clarity stage will
  and won't catch.

### 5.3 Concrete end-to-end scenarios

- **Preventing a wasted expensive call**: an agent receives "fix it" from a user. The
  clarity heuristic catches this in under a millisecond (no API call), returns a clarifying
  question, and zero tokens are spent on a guess that would likely have been wrong anyway.
- **Catching an oversharing risk**: an agent's response to "pull the customer data" includes
  raw email addresses and phone numbers. The DLP scan flags this on the *response* side (not
  just the prompt), surfacing it in the flagged-events table even though the original
  request looked innocuous.
- **Cutting cost without sacrificing quality**: a batch of 100 routine email-rewrite
  requests gets routed to Haiku automatically (roughly 5-10x cheaper per token than Opus),
  while a same-day complex refactor request gets routed to Opus — without a human making
  either routing decision.
- **Auditing Copilot alongside custom agents in one place**: a security team runs the
  Copilot connector sync and sees Copilot-originated events sitting in the same dashboard,
  with the same flagging logic, as their custom LangChain agents — one pane of glass instead
  of two disconnected tools.

---

## 6. Model router — scoring rules reference

The router (`lib/router.ts`) computes one complexity score per request, then looks that
score up against two independent tables — one for model tier, one for effort level. This
section documents the exact rule set, since it's a hand-built heuristic (not derived from
any external benchmark or Anthropic guideline — see the honest caveat below).

### Scoring inputs

| Signal | Score impact |
|---|---|
| Prompt > 120 words | +2 — **except** when the prompt looks like bulk list-like data (see below), where this is capped at +0 |
| Prompt 41–120 words | +1 |
| Contains code syntax (`` ``` ``, `function`, `class`, `def`, `import`, `const`, `=>`, `select *`) | +2 |
| Each high-complexity keyword — *architect, refactor, debug, algorithm, database schema, security, vulnerability, multi-step, reasoning, prove, root cause, migrate, compare and contrast, strategy, design a system* | +2 each |
| Each low-complexity keyword — *rewrite, shorten, summarize, fix typo, translate, reformat, email, tone, capitalize, spellcheck, list, yes or no* | −2 each |
| More than 2 list/bullet markers | +1 |

**"Large workload isn't automatically complex"** — a prompt that's long mainly because it
contains a big volume of repetitive, list-like data (e.g. "capitalize each of these 200
names," pasted as 200 numbered lines) shouldn't get the same length-based score bump as a
prompt that's long because it's genuinely dense reasoning. Detected as more than 15 list/step
markers with no accompanying code signal and no high-complexity keyword — when that's true,
the length bonus is capped at +0 rather than the usual +2, since sheer volume of simple items
shouldn't single-handedly push a request toward a more expensive model. This is a targeted
exception, not a general discount: a long list that *also* contains a real complexity signal
(a code block, "refactor," "vulnerability," etc.) is routed normally — see the regression test
in `test/lib/router.test.ts` that specifically confirms this doesn't over-apply.

### Table 1 — model tier

| Score | Tier | Model ID |
|---|---|---|
| ≤ −1 | Haiku | `claude-haiku-4-5-20251001` |
| 0 to 3 | Sonnet | `claude-sonnet-5` |
| ≥ 4 | Opus | `claude-opus-4-8` |

### Table 2 — effort level

| Score | Effort |
|---|---|
| ≤ −1 | low |
| 0 to 1 | medium |
| 2 to 3 | high |
| 4 to 5 | xhigh |
| ≥ 6 | max |

Both tables read off the *same* score via two separate lookups — a request is scored once,
then mapped twice.

### Worked example

*"Refactor the auth module, fix the security vulnerability, debug the race condition"*

`refactor` (+2) + `security` (+2) + `vulnerability` (+2) + `debug` (+2) = **score 8** →
**Opus**, effort **max**.

### What's grounded in real guidance, and what isn't

The five-level effort scale (`low`/`medium`/`high`/`xhigh`/`max`) and the general principle
of when to reach for each level come from Anthropic's own prompting documentation for Opus
5 / Opus 4.8 — real source, not invented. The specific keyword lists, the +2/-2/+1 scoring
weights, and the score thresholds that decide each tier boundary are a hand-tuned heuristic
with **no external source** — not derived from a benchmark, a research paper, or any
published guideline. It's legible and testable (see `test/lib/router.test.ts`), but not
validated against real-world routing accuracy data. A production version would replace this
with a small trained classifier and/or evaluation-backed routing, as noted in the code
comment in `lib/router.ts` itself.

---

## 7. What's real vs. simplified

Being explicit about this matters more than hiding it — see `README.md` for the full list.
In short: the governance logic (clarity, routing, DLP, cost, logging) is fully real and
tested end to end. The infrastructure around it (storage, auth, the Copilot connector's live
data source) is intentionally minimal for an MVP, with a clear, documented path to the
production version of each piece.
