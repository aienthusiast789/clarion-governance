# Agent Governance MVP

A governance layer for AI agents: every request is checked for ambiguity, routed to the
cheapest capable model, scanned for sensitive data, and logged with full token/cost
attribution — before and after the model call.

This is a scoped MVP built to demonstrate the architecture of a larger product concept
(see `docs/product-context.md`), not a production system. It runs with zero configuration
in a mocked mode, and switches to real Claude API calls the moment you add a key.

**For the full feature list, architecture, and use cases, see [`docs/DOCUMENTATION.md`](./docs/DOCUMENTATION.md).**

## Two deliverables, one relationship

This repo is branded **Clarion** — the same name as `clarion-sales-demo.html`, a separate
single-file marketing/pitch artifact. They're not two unrelated things: the HTML file is the
*pitch*, this app is the *product*. Design tokens (`tailwind.config.ts`, `app/globals.css`)
match the sales demo's navy/gold palette and Public Sans/Source Sans/JetBrains Mono type
system on purpose, so clicking from the marketing page into a live console or dashboard
feels like one coherent product, not two disconnected experiences. To present both together:
run this app (`npm run dev`, defaults to `localhost:3000`), open the HTML file in a separate
tab, and use its "View live dashboard" / "Open the live console" links, which point at the
running app.

## Pipeline

```
Ingest → Clarity check → Prompt optimizer → Model router → Model call → Token/cost + DLP scan → Log
```

1. **Clarity check** — a hybrid heuristic + LLM-judge stage. Obvious cases (too short, vague
   pronoun references, or clearly specific requests) are resolved with free rule-based logic;
   only genuinely borderline requests spend an API call on a Haiku-based judge. If a request
   is ambiguous, the pipeline stops **before** any tokens are spent on the main model and
   returns a clarifying question instead.
2. **Prompt optimizer** — lightweight structural cleanup (whitespace, framing) applied for
   free on every request. This is the "silent rewrite" half of what a fuller implementation
   would do with a proper prompt-optimization loop.
3. **Model router** — a transparent, rule-based complexity scorer that picks Haiku (cheap),
   Sonnet (balanced), or Opus (complex) based on length, code signals, and keyword patterns.
   Every decision logs its score and reasoning — no black box.
4. **Model call** — real Anthropic API call if `ANTHROPIC_API_KEY` is set, otherwise a
   deterministic mock so the app is fully demoable without one.
5. **Token & cost tracking** — pulls real usage from the API response (or estimates it in
   mock mode) and prices it against current per-model rates.
6. **Sensitive data scan** — regex-based detection of emails, phone numbers, SSNs, credit
   card numbers, and API/AWS keys, run on **both** the prompt and the model's response.

Every event is logged to a local JSON store and surfaced on the dashboard: cost by model
tier, requests by agent, flagged events, and how often the clarity stage prevented a wasted
call.

## Running it

Requires a local Postgres (or point `DATABASE_URL` at any Postgres instance — Docker,
Postgres.app, whatever you have). Tables are created automatically on first request; no
separate migration step.

```bash
createdb clarion_dev            # one-time, if you don't already have a local Postgres db for this
npm install
cp .env.example .env.local      # DATABASE_URL defaults to localhost if left blank; ANTHROPIC_API_KEY optional — mock mode works without it
npm run dev
```

**Don't run `npm audit fix --force`.** The "high severity vulnerabilities" npm reports after
install are routine noise present in nearly every Node project's dependency tree and don't
affect this app. `--force` upgrades packages to newer major versions (including Next.js
itself) that this codebase wasn't built or tested against, and can break the build — the CSS
`@import` ordering rule is stricter on newer Next.js/Turbopack, for example.

Open `http://localhost:3000`. Try the **Playground** to run individual requests through the
pipeline, the **Dashboard** to see aggregate stats after a few requests, **Pricing** for the
action/credits reference table, **Prompt examples** for good-vs-bad prompt pairs, and
**Integrations** for how a real client would actually plug this into their product.

## Deploying (Render)

`render.yaml` defines the web service and a managed Postgres database together — Render
provisions both from one file:

1. Push this repo to GitHub.
2. In Render, "New" → "Blueprint" → point at the repo. It reads `render.yaml` automatically.
3. Set `ANTHROPIC_API_KEY` and `ADMIN_KEY` in the Render dashboard under the service's
   Environment tab — never commit these. `DATABASE_URL` is wired automatically from the
   Postgres addon `render.yaml` provisions.
4. Deploy. Every subsequent `git push` to your default branch redeploys automatically.

This gets you HTTPS by default (Render terminates TLS for you, no cert setup), git-push
deploys, dashboard-managed environment variables, and — the part that actually mattered —
real Postgres instead of a file that silently breaks under concurrent writes. That last one
was verified directly, not assumed: 20 concurrent requests fired at once against a local
Postgres produced exactly 20 rows with 20 distinct IDs — the exact failure mode (lost writes
under concurrent access) that the old JSON-file storage was vulnerable to.

Other platforms work too — Railway is a close second (same "connect a repo, get a database"
model), Vercel requires wiring up a separate managed Postgres (Neon, Supabase) since Vercel
itself doesn't host databases and its serverless functions have a read-only filesystem,
which is what made the old JSON-file approach a hard blocker there specifically.

## Document upload (Live console)

Upload a real document — `.txt`, `.md`, `.csv`, `.json`, `.log` (read directly in the
browser), or `.pdf`, `.docx` (parsed server-side via `pdf-parse` and `mammoth`) —
as reference content. Excel uploads (`.xlsx`, `.xls`) are turned off for security
reasons; export the sheet as CSV instead. The document text flows into the same
`referenceContent` field the caching feature already uses, so uploading a document and
asking a question about it produces a real input-token count covering **both** the
document and the prompt together — not two separate estimates. This was already true of
the existing pipeline (`callClaudeWithCaching` sums the system block and user message
token counts, whether from real Anthropic usage data or the local estimate), so the new
work here was specifically getting real text out of binary formats, not new token math.

Verified against real generated test files (not just trusting the parser libraries): a
real `.pdf` and `.docx` were each parsed and the extracted text matched exactly
what was written into the source file. One real bug was found and fixed in the process —
`pdf-parse` (built on `pdfjs-dist`) tries to load a worker file via a relative path that
Next.js's server bundler doesn't preserve; fixed by pointing `PDFParse.setWorker()` at the
file's real absolute path on disk (see `app/api/parse-document/route.ts`).

## Session runtime cost (Claude Managed Agents)

`/api/report` (Pattern B) optionally accepts `sessionActiveSeconds` for clients running a
Claude Managed Agents session, billed at $0.08/hour on top of token cost. **This must be
Anthropic's own reported number** — copied directly from `session.usage.active_seconds` in
a real Sessions API response — never computed locally via timestamps. Clarion has no
concept of a session's running/idle state on its own; that distinction only exists inside
Anthropic's real session tracking, so this deliberately doesn't try to approximate it.

Verified against Anthropic's own published worked example, not just internal consistency:
their docs show a 1-hour Opus 5 session (50k input tokens, 15k output tokens) totaling
exactly $0.705. Reproduced that exact number through the real, running `/api/report`
endpoint — see `test/api/session-runtime.test.ts`.

## What's captured from Claude's real API responses vs. what isn't

Not every Anthropic pricing modifier has a corresponding field to read — worth being
precise about which is which:

| Modifier | Real response field | Captured in Clarion? |
|---|---|---|
| Prompt caching | `usage.cache_creation_input_tokens`, `usage.cache_read_input_tokens` | Yes — drives the whole caching feature |
| Session runtime (Managed Agents) | `session.usage.active_seconds` | Yes, via client self-report on `/api/report` — see below |
| Fast mode | `usage.speed` (`"fast"` \| `"standard"`) | Yes, read and stored when present — but Clarion never *requests* fast mode itself (no `speed: "fast"` parameter, no beta header), so this will typically be `undefined` on real calls today. Scaffolding for later, not active use. |
| Batch API discount | *(no response field — determined by which endpoint you call)* | Not applicable; nothing to read |
| Long context pricing | *(no response field — no separate tier for the models used here)* | Not applicable; Sonnet 5 and Opus 4.8 bill the full 1M-token window at one flat rate |

## Missing-content clarity checks

Three more deterministic checks in `lib/clarity.ts`, closing a related gap: a prompt can
reference content that was never actually provided — "summarize the attached document"
with nothing uploaded, "review this code" with no code anywhere, "rewrite this email" with
no email text. Each burns a real model call before the model itself has to ask what you
meant, exactly the failure the clarity stage exists to prevent.

**A real false-positive bug caught and fixed before shipping**: the first version of the
attachment check used a raw word-count threshold ("block if under 30 words"), and
incorrectly blocked a 29-word prompt that had real content pasted inline — landing one word
under an arbitrary cutoff was enough to trigger it. Replaced with a structural check (a
colon or quotes followed by substantial text) that doesn't degrade near a magic number.

**Three pre-existing tests broke when this shipped, and that was a real, not a false,
signal**: several older tests used "rewrite this email to sound professional" as their
example "clearly fine" prompt — written before this feature existed. That's exactly the
pattern the new email check correctly flags (an instruction to rewrite an email with no
email content attached). Fixed by updating those tests' example prompts, not by weakening
the new check — the old tests were relying on an example that, in hindsight, was itself
ambiguous.

Also stress-tested against real false-positive risks before shipping: "the code of
conduct," "QR code," "bar code," "zip code," and "dress code" all correctly do NOT trigger
the code-review check, despite containing the word "code."

## Clarity-triggered dashboard stat — the same bug, found a second time

Reported live: 40 real requests sent to the deployed product, several genuinely ambiguous,
but the dashboard's "Clarity Triggered" stat stayed at 0 the entire time. Root cause was
**exactly the same structural bug already found and fixed once for blocked subagent
spawns**: `app/api/process/route.ts` returns immediately when a request is flagged
ambiguous, before the line that writes anything to Postgres — so a clarity block was never
recorded anywhere, and the stat was filtering a table (`events`) for a condition that could
never exist there.

Fixed the same proven way: a dedicated `clarity_blocks` table (`lib/clarityBlocks.ts`),
written right before the early return, with `getStats()` now querying that real table.

Verified the same rigorous way as the first time this bug was found: a new regression test
(`test/api/clarity-triggered-count.test.ts`), deliberately reverted to confirm it actually
fails against the old buggy code (`expected 0 to be greater than or equal to 1` — the exact
symptom reported live), restored and confirmed passing again, then proven against the real
running server — sent one ambiguous request, confirmed the dashboard stat read 1, then
queried Postgres directly and found the real row, not just trusted the API response.

Worth naming as a pattern, not just a one-off: any future "governance stage blocks and
returns early" feature needs to record that block somewhere itself — an early return, by
definition, never reaches the code that logs a normal completed event.

## Phase 1 of the governance spec — Action schema + Agent Identity + GovernanceEvent

The first of six planned phases implementing `Clarion_MVP_Six_Features_Implementation_Spec.docx`,
additive throughout — no existing table, route, or test was removed or altered in behavior.

**Agent registry** (`lib/agents.ts`) — every request now resolves (or auto-registers, same
"fall open for zero-config" convention as everywhere else in this project) a real agent
identity: status, environment, and the allowlist/budget fields the spec describes.
**Not yet enforced** — an unknown or suspended agent can still act; that's explicitly the
Policy Engine's job, Phase 2, matching the spec's own IDENTITY-then-POLICY stage separation.

**Unified governance event stream** (`lib/governanceEvents.ts`, `governance_events` table) —
correlated by `trace_id`/`parent_trace_id` across all three integrations. Deliberately
written **alongside**, not instead of, the existing `events`/`blocked_spawns`/`clarity_blocks`
tables — migrating those is real, separate work with its own regression risk.

**trace_id reuses existing correlators rather than inventing new ones**: the Gateway path
uses each request's own event ID (already a real UUID on every `PipelineEvent`) as its trace
ID, and a spawned subagent's existing `parentRequestId` becomes its `parent_trace_id` for
free. Pattern B's existing `requestToken` — already returned by `/api/check` and echoed back
to `/api/report` — now doubles as the trace ID linking those two calls. No parallel ID system.

**MCP wired in too, not just the two HTTP routes** — closing a real gap flagged during
analysis: MCP builds its own event inline rather than sharing route logic, and without
explicit attention it would have silently bypassed the new audit trail entirely.

**A real regression caught and fixed before this shipped**: the first schema draft typed
`trace_id`/`parent_trace_id` as strict `UUID` columns. Six pre-existing tests immediately
failed — several use a plain `"x"` placeholder as a `requestToken` when testing `/api/report`
in isolation, which isn't valid UUID syntax. Fixed by typing those columns `TEXT`, matching
how `blocked_spawns.root_request_id` already handles the same kind of client-supplied
correlator. All 92 pre-existing tests pass again after the fix.

**Minimal, deliberately unpolished UI** (`/governance`) — enough to see and verify what
Phase 1 records; the full Trace Explorer (filters, search, export, retention, access control)
is explicitly Phase 5's scope, not built prematurely here.

Verified live against the real running app, not just the test suite: sent a real request
through the Gateway, confirmed the governance event's trace ID matches the event ID exactly;
ran a full Pattern B check→report round trip and confirmed both events share one trace ID by
querying Postgres directly; sent a genuinely ambiguous request and confirmed the agent still
gets registered even though the request itself was blocked.

15 new tests (`test/lib/agents.test.ts`, `test/lib/governanceEvents.test.ts`,
`test/api/phase1-governance.test.ts`), 107 total, all passing.

## Phase 2 of the governance spec — Policy Engine

`lib/policyEngine.ts` — one deterministic evaluator, called identically by the Gateway,
Pre-flight, and MCP (a new `evaluate_policy` MCP tool, alongside the existing ones) — no
separate decision logic per integration. Policies are versioned by creating a new row per
version, never mutated in place, so a governance_event recorded today permanently references
the exact immutable policy version that produced its decision, even after the policy has
since changed.

**Precedence** (matches the spec's stated business rules exactly): any matching BLOCK rule
wins outright; else any matching APPROVAL rule wins; else any matching ALLOW rule wins; else,
only if some relevant policy explicitly opted into `defaultDeny`, BLOCK — otherwise ALLOW.

**A real design bug caught before this ever touched the pipeline**: the first version made
"no rule matched" implicitly deny by default for *any* policy. That meant creating one narrow
policy — e.g. "cost > $1 → APPROVAL" — would have silently blocked every unrelated cheap
request too, the instant it existed. Caught via 19 hand-written test cases run against an
isolated prototype *before* writing the real module, including the specific case that exposed
it: "a cheap request must not be blocked by an unrelated narrow policy." Fixed by making
default-deny an explicit per-policy opt-in (`PolicyRecord.defaultDeny`) rather than an
implicit global behavior — re-verified against the real, Postgres-backed module afterward,
not just the prototype.

**Enforcement is genuinely pre-execution**, using a worst-case pre-call cost estimate (real
token counts aren't known until after the model responds) — the only honest way to gate a
cost policy *before* the spend it's meant to prevent. Verified live, not just in tests: a real
policy ("cost > $0.001 → APPROVAL") created via the API, dry-run tested first (correctly
predicted APPROVAL with zero side effects), then a real Gateway request against that same
policy — confirmed via a direct Postgres query that the resulting governance event shows
`cost_usd: 0`, proving no model was actually called before the block took effect.

**Dry-run** (`/api/policies/dry-run`) runs the identical evaluator with zero side effects — no
governance event, nothing actually enforced — satisfying the spec's "rules must be testable
before activation" requirement.

Minimal admin-gated UI at `/policies` (list, single-rule policy creation, dry-run tester) —
kept out of the main nav, same as `/settings/keys`, since there's no real per-user role system
yet to gate nav-level visibility properly; both are configuration tools, not read-only pages
like `/governance`.

14 new tests (11 for the evaluator itself, 3 proving the real wiring), 121 total, all passing
— including a full run with zero policies configured, confirming Phase 2 changes nothing about
existing behavior until a policy is actually created.

## Phase 3 of the governance spec — Tool-Call Governance

**Scope decision, stated explicitly rather than assumed**: Clarion governs a *submitted
intent* to call a tool (`/api/tool-call`, plus `evaluate_tool_call` in MCP) — the caller asks
"should I do this?" before doing it, the same advisory shape as Pattern B. This does not add
a real tool-execution proxy; that would be a materially different, likely unnecessary
architecture change given Clarion's existing shape as a governance layer, not an execution
engine.

**Two layers, in order**: a BASELINE layer (`lib/toolGovernor.ts`) encoding the spec's own
hardcoded rules directly — unauthorized tools are blocked, destructive actions are blocked by
default (both implemented as ONE mechanism: a tool's `allowedActions` list, defaulting to
`["READ"]` only, so DELETE/WRITE/SEND_EXTERNAL/CREATE_AGENT all require explicit opt-in) —
then the exact same Policy Engine from Phase 2 for anything else an operator wants to layer
on top. This is also where Phase 1's `Agent.toolAllowlist` field — introduced but never
enforced until now — actually starts mattering.

**"Model-generated arguments are never trusted automatically"** — every call's arguments are
scanned (reusing the existing DLP and action-safety scanners, unconditionally, before either
governance layer runs) — verified live with a real SSN in a tool-call argument, correctly
flagged (`dlpFlagCount: 1`) without being treated as automatically fatal, the same risk-signal
pattern DLP already uses elsewhere.

**A real gap caught while building this**: the Policy Engine's condition value table (from
Phase 2) didn't include the new `toolActionClass` field at all — a policy author couldn't
have written a rule like "DELETE actions require approval" even though that's the most
natural rule for this exact phase. Added it, then wrote a test proving a policy can target
`toolActionClass` specifically without affecting other action classes on the same tool.

Verified live end-to-end, not just in tests: registered a real tool via `/api/tools`
permitting only READ and DELETE, then confirmed all four cases against the actual running
server — an unauthorized WRITE attempt blocked, the explicitly-permitted DELETE allowed, an
unregistered tool blocked, and a sensitive-argument call correctly flagged — then queried
Postgres directly and found all four real `tool_call_evaluated` rows with the right decision
and action class.

14 new tests, 135 total, all passing.

## Phase 4 of the governance spec — Human Approval / Intervention

**The design decision, stated explicitly**: Clarion has no job queue, and I didn't add one (rule
15 — genuinely unnecessary here). Instead, an approval-required request is stored VERBATIM
— the exact original body, not a summary or reconstruction — and a human's approval directly
triggers real re-execution of that exact stored request. The original caller polls
`/api/approvals/{id}` to learn the outcome, since their initial HTTP call already returned.

**This is the first genuinely stateful workflow in Clarion** — every prior phase was
synchronous request/response. Two different resume mechanisms were needed because of one
real constraint: `/api/process` is bound to a fixed Next.js route-handler signature, so its
resume bypass has to travel as a request-body field (`approvedApprovalId`, validated against
a stored SHA-256 hash of the original request — never derivable by an external caller,
single-use, consumed on approval). `evaluateToolCall` is a plain function, so it gets a
genuinely safer mechanism: a real TypeScript parameter (`skipPolicyEngine`) with no field to
guess or replay. Both are documented as internal-only in code, not part of any public request
shape a normal client would ever set themselves.

**Baseline checks still run even on resume, deliberately** — approval only ever bypasses the
specific Policy Engine decision that required it; a tool's registration, allowed-actions, and
an agent's tool allowlist are hard rules, not something a human approval should silently skip.

**Fails safe on expiry** (spec rule) — checked lazily on every read rather than needing a
background sweep job (no new infrastructure): a pending-but-past-due record flips to
`expired` the moment anything looks at it, and both approving and rejecting an expired
record are refused outright.

**A real risk I prioritized extra verification for**: the approve-and-resume path calls
`/api/process`'s exported POST handler directly from inside another route — no HTTP round
trip. This is exactly the shape of bug that bit `pdf-parse` earlier (worked in direct
function-call testing, broke in the real bundled server), so beyond the automated suite this
was verified against the actual `npm run build && npm start` production server: a real policy
created, a real request pushed into `approval_required`, polled and confirmed `pending`,
approved with a real human identity, and confirmed via direct Postgres query that it
genuinely re-executed — real cost, real generated response, `consumed_at` set, matching
`execution_result` stored. The reject path and double-decide prevention were verified live
the same way, including confirming a rejected approval's row shows `consumed = false`.

17 new tests (11 for the approvals module itself, 6 proving full end-to-end resume for both
model-call and tool-call approvals), 152 total, all passing.

## Closing the Phase 4 visibility gaps

Four gaps were identified after Phase 4 shipped, and closed before starting Phase 5:

1. **The Live console now understands `policy_blocked` and `approval_required`** — previously
   unhandled statuses that fell into a generic "Unexpected response" error message, even
   though neither is actually an error. Each now gets its own clear message in the Playground.
2. **A live pending-approval badge in the main nav**, next to a newly-added "Approvals" link
   (previously URL-only). Polled every 30 seconds via a new, deliberately non-admin-gated
   count endpoint (`/api/approvals/count`) — a bare number isn't the sensitive part of an
   approval; who requested what and why is, and that stays behind the existing admin gate.
   This is an honest, proportionate stand-in for real notifications, not a claim to be one —
   Clarion has no push/email/websocket infrastructure, and building one solely for this would
   be exactly the kind of unnecessary new infrastructure the spec's own rules caution against.
3. **A "Pending approvals" stat card on the dashboard**, using the same count endpoint.
4. **A real fix for a UX trap**, found while closing gap 2: adding "Approvals" to the nav
   without addressing this would have let a non-admin visitor click through to a page that
   silently failed to load its list (the underlying data is admin-gated). The page now
   detects a 401 specifically and shows a clear "Admin access required" message instead of a
   blank or endlessly-loading table.

Verified live: the count endpoint confirmed going from 0 to 1 the instant a real request hit
an approval-required policy, the "Approvals" nav link confirmed present in the actual
rendered HTML, and the approvals page confirmed loading correctly end to end.

## Phase 5 of the governance spec — Audit / Trace Explorer

**A real correlation gap found while designing this phase**: resuming an approved request
always minted a fresh trace ID (the Gateway generates one on every invocation), so
"blocked → approved → executed" was never actually linked by `trace_id` — only indirectly
through the `approvals` table. Fixed with a new, deliberately separate `approvalOriginTraceId`
field (not reusing `parentRequestId`, which would have triggered the subagent governor's
fail-closed parent-verification and incorrectly blocked every resume).

**A regression this fix caused, caught by the full test suite, and fixed properly**: adding
`approvalOriginTraceId` to the resumed request body broke the hash-matching check Phase 4's
resume mechanism depends on — `hashRequestBody` only excluded `approvedApprovalId`, so the
resubmitted request (now carrying an extra field the originally-stored request never had)
could never match its own stored hash again. The core "approving genuinely executes the
original request" test failed immediately. Root-caused and fixed by excluding both fields
from the hash, not just one — confirmed against the full 165-test suite afterward, not just
the one broken test.

**`clarity_blocks` and `blocked_spawns` gained a `trace_id` column** — added via both
`CREATE TABLE` (fresh installs) and an explicit `ALTER TABLE ADD COLUMN IF NOT EXISTS`
(already-existing production tables, since `CREATE TABLE IF NOT EXISTS` is a no-op against a
table that already exists — schema.sql runs as one file on every app start, so this had to be
handled explicitly rather than assumed).

**Real redaction, not just detection** — `redactSensitiveData()` reuses the exact same regex
patterns as the existing DLP scanner (so detection and redaction can never drift apart), but
is a genuinely separate function rather than a change to the existing scanner, which is used
throughout the pipeline purely as a risk-signal counter and shouldn't have its behavior
altered.

**A hard, database-level append-only guarantee** — a Postgres trigger rejects any `UPDATE` or
`DELETE` against `governance_events`, verified live by attempting a real `UPDATE` via `psql`
directly against the running production database and confirming Postgres itself refused it.
Honest about its actual scope: this stops any application code path from mutating history —
the real threat model "UI users cannot edit historical decision evidence" describes — not a
claim that raw database-console access is prevented, which no application-level guarantee
can promise.

**Retention is the one deliberate, audited exception to that guarantee** — `purgeOlderThan()`
disables the trigger for the exact duration of its own transaction, then re-enables it.
Manually triggered, not automatic — no scheduler exists in this stack, and adding one solely
for this would be exactly the kind of unnecessary new infrastructure the build rules caution
against.

**Filters, search, and CSV export** extend the existing `/api/governance-events` route rather
than duplicating it, and the trace-detail path now returns a fully correlated, per-event
timeline — pulling matching detail from whichever legacy table (`events` / `clarity_blocks` /
`blocked_spawns`) actually recorded it — instead of the bare governance_events rows Phase 1
shipped with.

Verified live against the real production build, not just the test suite: the full
policy → approval → execution → timeline chain, confirming the timeline's `parentTraceId`
genuinely links back to the original blocked attempt; filters and CSV export against real
data; and the append-only guarantee tested with an actual `psql UPDATE` against the running
database.

13 new tests, 165 total, all passing — including a direct regression test for the exact
hash-matching bug found and fixed mid-phase.

## Closing the Trace Explorer redaction gap: a real admin-key input

Found via a real screenshot: the Trace Explorer's own subtitle promised unredacted access
"with admin access," but no page in the app had any mechanism to actually send an admin key
— every route already correctly checked `x-admin-key` server-side (confirmed consistent
across all six admin-gated routes), but nothing on the frontend ever provided it. This wasn't
specific to the Trace Explorer — it affected `/settings/keys`, `/policies`, `/tools`, and
`/approvals` identically, so one shared fix was built rather than five separate ones.

`lib/useAdminKey.ts` — a small hook persisting the key to `sessionStorage` (not
`localStorage`, which persists indefinitely — a semi-sensitive credential shouldn't outlive
the browser tab) — and `components/AdminKeyInput.tsx`, one reusable input, wired into all five
pages. Each page's admin-gated `fetch()` calls now send `x-admin-key` when a key is present,
and re-fetch automatically if the key changes mid-session — entering it after already viewing
a redacted trace doesn't require a manual page refresh.

Verified live with a real `ADMIN_KEY` set on the running server, against one real trace
containing genuine sensitive data (a real email/phone in the prompt): confirmed redacted with
no key, genuinely unredacted (the real email visible) with the correct key, and — importantly
— still redacted with a wrong key, proving this checks the actual key rather than just
whether any value was supplied.

No test changes were needed — this was a frontend-only fix; the backend authorization it
relies on was already covered by existing tests. All 165 tests still pass.

## Phase 6 of the governance spec — Governance Attack Simulator (final phase)

Synthetic scenarios, run against the REAL, currently-configured policies and tools — the
point is answering "does my actual governance configuration behave the way I intend, today,"
not testing against fixtures. A scenario declares an expected decision (ALLOW/BLOCK/APPROVAL);
running it compares that against what the real engine decides right now, and records the
comparison in a persistent run history — a genuine regression suite for governance
configuration, not a one-off dry-run tool.

**A careful, low-risk refactor of already-tested code**: running a `tool_call` scenario
safely needed the exact same decision logic `evaluateToolCall` uses, but with zero side
effects — no governance event, no real approval, and critically, no agent
auto-registration (which `resolveOrRegisterAgent` does on every real call — exactly backwards
for a simulator, since "does an unregistered agent get blocked" needs the agent to genuinely
not exist). Extracted a pure `evaluateToolCallDecision` core out of `evaluateToolCall`, taking
already-resolved agent/tool records as parameters rather than resolving them itself — real
traffic still auto-registers via `resolveOrRegisterAgent`, the simulator uses read-only
`getAgent` instead, and both share the identical decision logic underneath. A real bug was
caught immediately on review before this ever ran: the "agent not registered" error message
referenced a field that didn't exist on the type it was given. Fixed before testing began. The
full 165-test suite (unrelated to this refactor) was re-run immediately after to confirm zero
behavioral change to the real, already-shipped tool-call path — all 165 passed.

**Two real test bugs found and fixed, not application bugs**: two new tests initially failed
with "expected ALLOW/APPROVAL, got BLOCK." Isolated each to a single failing test running
completely alone to rule out cross-test contamination, which confirmed the application was
behaving correctly — both tests used a brand-new, never-registered `agentId` while expecting
the scenario to reach the Policy Engine layer, but an unregistered agent is correctly blocked
at the baseline layer first, exactly as designed. Fixed the tests to register the agent before
asserting on Policy Engine behavior specifically — including a third test
(`agentStatusOverride`) that technically already passed but wasn't actually exercising the
override mechanism for the same underlying reason, caught on a closer read rather than left
as a coincidentally-green test.

**`agentStatusOverride` simulates "what if this agent were suspended"** without touching the
real agent record — verified by registering a genuinely active agent, running a scenario that
overrides it to `suspended`, confirming the simulated decision reflects the override, and then
confirming the REAL agent's status is still `active` afterward.

Verified live on the real production build, not just the test suite: created the three
built-in example scenarios (unregistered tool, unregistered agent, SEND_EXTERNAL with no
destination — all covering real baseline rules from earlier phases), ran them all, confirmed
all three pass against the actual live configuration, then queried Postgres directly with a
targeted `WHERE agent_id LIKE 'live-sim%'` filter and confirmed exactly zero rows exist in
either `agents` or `governance_events` for the scenario's agent IDs — genuine proof of zero
side effects, not just trusting the code.

11 new tests, 176 total, all passing.

---

**This completes all six phases of `Clarion_MVP_Six_Features_Implementation_Spec.docx`.**

## Multi-condition policies in the Policies UI, and a real bug found while verifying it

The Policy Engine has supported multi-condition (AND) rules since Phase 2, but the Policies
page form only ever exposed a single condition row — several genuinely meaningful policies
(e.g. "sensitive data detected AND it's leaving via SEND_EXTERNAL") need two conditions
together, not one. The form now supports adding/removing condition rows freely, submitting
the full array to the same backend that already handled this correctly.

**A real, previously-hidden bug found while live-testing this**: the dry-run endpoint
hardcoded `actionType: "model_call"` and never read `toolActionClass`, `toolId`, or
`destination` from the request at all — meaning it was structurally incapable of testing any
`tool_call` policy, including the exact multi-condition example above. This has been true
since Phase 3 added `toolActionClass` as a condition field; nobody had tried to dry-run a
tool-call policy through this endpoint until now, so it went uncaught. Found via a live test
that should have returned `APPROVAL` and returned `ALLOW` instead. Fixed to genuinely accept
and forward the fields it was silently dropping, with two new regression tests — one
confirming tool_call dry-runs work at all, one confirming true AND semantics (a request
matching only one of two conditions correctly does NOT trigger the policy; matching both
does) — plus a live re-verification of the exact original failing scenario, now correct.

2 new tests, 178 total, all passing.

## Live console now checks back on pending approvals

Found via a real report: after approving a request on the Approvals page, navigating back
to the Live console showed nothing — an empty "send a request" state, no trace, no record of
what happened. Root cause: `GET /api/approvals/{id}` (the status-check endpoint) has existed
since Phase 4, but the Playground was never actually wired to call it. Once a request hit
`approval_required`, the page showed the warning and simply stopped — the Playground's React
state is entirely client-side and resets on navigation, and nothing ever polled to learn the
eventual outcome.

Fixed with a real polling loop: once a request needs approval, the page checks
`GET /api/approvals/{id}` every 4 seconds. If it's approved, the REAL execution result (the
actual trace, actual cost — not a reconstruction) replaces the pending message automatically,
no page refresh needed. If rejected or expired, a clear message shows who decided it and why,
instead of silently going back to an empty state.

Verified live against the real backend contract this depends on, not just the frontend code:
confirmed `GET /api/approvals/{id}` returns `status: "pending"` while waiting, `status:
"approved"` with a genuine `executionResult.event` (real cost included) once approved, and
`status: "rejected"` with `decidedBy`/`decisionNote` populated for the other outcome —
exactly the shape the new polling logic depends on. No test changes needed — this is
frontend-only, and relies entirely on an endpoint whose behavior was already covered by
Phase 4's tests. All 178 tests still pass.

## The polling fix needed one more piece: surviving actual navigation

The polling added moments earlier only worked if you stayed on the exact same Playground
page load the whole time — but the real workflow is: submit here, click through to
/approvals (a different page) to decide it, then navigate back. That navigation destroys all
React state, including the polling loop itself, so the natural way anyone would actually use
this completely defeated the fix.

Fixed by persisting the pending approval reference to `sessionStorage` (same proven pattern
as the admin-key fix) — the exact same JS object literal that was going into React state now
also gets written to `sessionStorage` the moment a request needs approval. A new effect on
page load checks for it and restores polling immediately, so a fresh page mount picks up
exactly where a previous one left off. The stale entry is cleared once resolved, and also
cleared in every other outcome branch (a fresh request completing normally, getting blocked,
etc.) so an old reference can never linger and get incorrectly restored later.

Verified: TypeScript compiles clean, the full production build succeeds, and the underlying
`GET /api/approvals/{id}` contract this depends on was already proven correct in the prior
fix. One honest limitation: this sandbox has no headless browser, so the literal act of
navigating away and back in a real browser tab couldn't be directly exercised here — the
fix is verified as correct by contract and by code, not by a literal click-through. All 178
tests still pass (frontend-only change, no test updates needed).

## Model router: a context-window fit check, ported from the ChatGPT-suggested router evaluation

Checked the router against Anthropic's own current docs (Models overview, Choosing the right
model) specifically for anything the hand-tuned heuristic might be missing. Two real findings,
one already correctly handled, one genuinely new:

**Already correct, just confirmed**: `effortForTier()` already refuses to send the `effort`
parameter to Haiku, with a comment noting Haiku doesn't document support for it — the fresh
docs confirm this precisely ("Default effort: Not supported" for Haiku 4.5, `high` for every
other current model).

**A real, previously-uncaught gap, now fixed**: the router scored requests purely on reasoning
complexity and never checked whether a prompt actually *fits* inside the tier it was about to
pick. Haiku 4.5 has a 200K token context window; Sonnet 5 and Opus 4.8 both have 1M. A request
could score as "simple" — no complexity keywords — while genuinely containing more text than
Haiku can accept at all, and the real API call would have failed outright on a context-window
violation unrelated to how hard the task was. `pricingConfig.json` now carries each tier's
real context window (sourced and dated the same way the pricing rates already are), and
`routeRequest()` checks fit *before* the complexity-based tier decision — a request that would
otherwise route to Haiku but doesn't fit gets redirected to Sonnet instead, with a reason that
says exactly why.

**A real bug caught in the test itself, not the code being tested**: the first version of the
test used the wrong token-estimation formula to construct an oversized prompt — assuming the
same word-count heuristic the complexity *scorer* uses internally, when the actual
`estimateTokens()` (from `lib/pricing.ts`) is character-length ÷ 4, a completely separate
calculation. The test silently failed to exceed the threshold at all. Caught by actually
running it and seeing the assertion fail, not by rereading the code and assuming it was
right — fixed by rebuilding the oversized prompt against the real formula.

Verified live end-to-end on the real running server, not just in tests: a genuinely huge
(~312K estimated token) low-complexity prompt correctly redirected to Sonnet with the exact
expected reason text, and a normal-sized low-complexity prompt confirmed still routing to
Haiku exactly as before — the fix doesn't over-apply.

2 new tests, 182 total, all passing.

## Destructive-action response gating (Gateway only) — post-spec addition

Scoped and built as discussed: `actionFlagCount` (the count of destructive-action patterns
already detected in a generated response) is now a real Policy Engine condition field, same
pattern as `dlpFlagCount`. A policy like `actionFlagCount > 0 -> APPROVAL` genuinely gates a
generated response before the caller ever sees it.

**Gateway only, by structural necessity, not choice** — Pre-flight and MCP never let Clarion
see the generated response at all (the client makes its own call directly), so this couldn't
exist for those integrations regardless of how it was built.

**A genuinely separate mechanism from the existing approvals system, not a variant of it** —
`held_responses` is its own table with its own lifecycle. The existing `approvals` table
stores an *unexecuted* request; approving it runs that request for the first time. This holds
an *already-generated* response; releasing it hands over something that already exists.
Conflating the two risked blurring what each one actually guarantees, so they were kept
deliberately separate — same admin-gated decide pattern, same 24-hour expiry, same
requirement for a named human identity, but two different tables and two different verbs
(resume-and-execute vs. release-and-hand-over).

**A real safeguard added while building this, not part of the original discussion**: the
status-polling endpoint never exposes the actual response text until it's genuinely been
released — verified live, confirming a pending held response returns `null` for its response
text and only reveals the real content after a human explicitly releases it. Without this,
"holding" a response would be pointless if the content leaked through the status check itself.

**Cost is always recorded honestly** — the model call has already happened by the time this
check runs, so the cost is spent either way; both BLOCK and APPROVAL outcomes record the real,
non-zero cost, never `$0`, confirmed live on both paths.

**A real test-quality bug caught and fixed**: the first version of these tests used a prompt
that happened to contain the word "code," which made the mock response generator return a
canned Python snippet instead of anything destructive — all four tests were passing vacuously,
never actually exercising the new code path. Caught by tracing the actual mock logic rather
than trusting green checkmarks. Fixed by adding a genuine, deterministic mock trigger for
destructive content to `lib/mock.ts` — which also makes this feature demoable without a live
API key, not just testable.

Verified live end-to-end on the real running server: a real destructive-triggering request
correctly held for review, confirmed not leaking its content before release, released to
reveal the exact original text, and a separate request under a BLOCK policy correctly withheld
outright with real cost recorded — all confirmed directly against the Postgres rows, not just
the API responses.

4 new tests, 186 total, all passing.

## A real gap found via a screenshot: the Playground never learned its own new statuses

The destructive-action response gating backend (BLOCK/APPROVAL for `actionFlagCount`) was
built, tested, and verified live — but the Playground's own status-handling code was never
updated to recognize the two new outcomes it can now return. Every real trigger of this
feature fell into the generic `else { setError("Unexpected response") }` branch — confirmed
directly from a live screenshot showing exactly that.

Fixed by mirroring the two existing, working patterns in this same file (`policyBlocked` and
`approvalPending`) rather than inventing new UI conventions:

- **`response_blocked`** — a new message block showing the reason and the real, non-zero cost
  already incurred generating the withheld response.
- **`response_held_for_review`** — same polling pattern as the existing approval flow (checks
  back every few seconds, survives navigating to `/approvals` and back via the same
  `sessionStorage` persistence technique used for approvals), pointed at the held-response
  status endpoint instead. Once released, the genuine original response text is shown inline —
  confirmed via the endpoint's own real behavior: withheld (`null`) before release, the exact
  original text after.

Verified against the real backend contract, not just the new frontend code in isolation: the
exact scenario from the reported screenshot reproduced live, confirming the backend's
`response_blocked` status string now has a real, matching handler — and separately, confirmed
the full `response_held_for_review` → poll → release → real-text-revealed cycle end to end
against the actual running server. Also verified, incidentally, that BLOCK correctly overrides
an APPROVAL policy on the same field when both are active — real policy precedence, not just
assumed.

All 186 tests still pass (frontend-only change; the backend contract it depends on was already
covered).

## Nav: Pricing, Prompt Examples, and Integrations grouped under a "Reference" dropdown

Scoped as the lower-risk half of a two-part nav reorganization discussed — this covers just
the read-only reference pages (rates, sample prompts, integration docs); the admin-page
grouping (Policies, Tools, Simulator, API Keys) was deliberately left for a separate decision.

Built as a genuinely reusable `NavDropdown` component (real click-outside-to-close handling,
active-state styling that highlights the group heading even while collapsed if the current
page is one of its items) — not a one-off, specifically so a second grouping later can reuse
the identical behavior rather than a subtly different second implementation.

Nothing about the three pages themselves changed — same routes, same content, same everything
except how they're reached. `NavLinks` renders on every page via the root layout, so this was
verified accordingly: confirmed server-side that the dropdown starts genuinely closed (the
three reference links are not present in the initial HTML at all, only the "Reference" toggle
itself), that all direct nav items are unaffected, and that visiting `/pricing` directly
correctly shows the "Reference" heading in its active state even while the dropdown stays
collapsed — proving the active-group logic works independent of open/closed state.

One honest limitation: this sandbox has no headless browser, so the actual click-to-open and
click-outside-to-close interactions could not be directly exercised here — verified structurally
(clean compile, correct conditional rendering, correct active-state logic) rather than by
watching a real click happen.

All 186 tests still pass (pure UI/nav change, no backend logic touched).

## Nav: an "Admin" dropdown for Tools, Simulator, and API Keys — the lower-risk half of Option A

The other half of the nav reorganization discussed. Of the two ways to do this — consolidate
everything admin-related (including moving Policies out of primary nav) into one menu, or add
the new grouping without touching anything already working — this is deliberately the second,
lower-risk version. Policies stays exactly where it is in primary nav; only three previously
URL-only pages (Tools, Simulator, API Keys) become discoverable, nothing existing is relocated
or removed.

Reuses the exact same `NavDropdown` component built for the Reference grouping — this is
precisely why that component was built generically rather than as a one-off: a second grouping
needed zero new interaction logic, just a second items list and a second render call.

Verified the same way as the Reference dropdown, and specifically confirmed the two dropdowns
operate independently: both "Reference" and "Admin" labels render, Policies is still a direct
top-level link exactly as before, the three admin items are correctly absent from the initial
HTML (both dropdowns start closed), and visiting `/tools` directly correctly shows the "Admin"
heading in its active state without affecting the Reference dropdown's state at all.

All 186 tests still pass (pure UI/nav change, no backend logic touched).

## Testing

```bash
npm test        # runs the full suite once
npm run test:watch   # re-runs on file changes
```

63 tests across 12 files (Vitest), all testing real code paths — no mocked-out business logic.
Route handler tests import `POST` from the actual `app/api/*/route.ts` files and call them
with constructed `NextRequest` objects directly, so the suite runs in ~3 seconds with zero
server boot required — faster and far more reliable than testing through a running dev
server (which this project's own build history shows can be flaky in CI-like environments).

Coverage: pure-function unit tests for the router (tier + effort selection), DLP scanner,
action-safety scanner, and cache-pricing math; full request/response integration tests for
`/api/check` and `/api/report` (Pattern B); an end-to-end test chaining both calls the way a
real client would; and an explicit regression test for a real bug found earlier in this
project's history (`/api/report` silently accepting missing token counts) — verified to
actually fail when that validation is removed, not just written to look like it would.

Tests never touch real dev data — `EVENTS_DB_PATH` and `API_KEYS_DB_PATH` (see `lib/db.ts`,
`lib/apiKeys.ts`) point both stores at scratch files during tests, reset before every test
via `test/setup.ts`. The key-management suite includes a full round trip proving a
*generated* key actually authenticates the *real* pipeline (not just the key-management API
in isolation), and a test proving revocation blocks a key immediately, mid-session, with no
restart.

## Integration patterns

Four ways to integrate, documented with working code on the **Integrations** page in-app:

- **Pattern A — gateway** (`/api/process`): client sends a raw prompt, this service does
  everything and returns the finished answer. Simplest integration, but the client's AI
  traffic flows through this service.
- **Pattern B — pre-flight check** (`/api/check` + `/api/report`): client keeps making their
  own model calls with their own key. They ask `/api/check` first ("is this clear, which
  model tier?"), then call the model themselves, then report back to `/api/report` for
  logging. Their AI traffic never leaves their own infrastructure — the pattern
  security-conscious enterprise clients actually want.
- **MCP server** (`mcp/server.ts`, run with `npm run mcp`): for MCP-native agents (Claude
  Desktop, Claude Code, Cursor). Exposes `check_clarity`, `route_model`,
  `scan_sensitive_data`, and `log_usage` as tools called directly over stdio.
- **Copilot connector** (`lib/connectors/copilotConnector.ts`, triggered via
  `/api/connectors/copilot`): Microsoft controls Copilot's inference pipeline directly, so
  this ingests interaction logs after the fact instead of intercepting live traffic. Runs on
  mock data by default — see the file for what real Graph/Purview integration would require.

## Prompt caching + cost calculator

Rather than auto-structuring every prompt into fixed categories, caching is exposed as a
simple, general-purpose primitive: an optional `referenceContent` field (a knowledge base,
policy doc, taxonomy, or few-shot set reused across many requests) that gets cached if it's
large enough, while the actual request is always sent uncached. This matches how caching is
actually used in production — a stable reference block shared across many calls — without
pretending every prompt fits one of a handful of hardcoded categories.

**Cache eligibility is automatic, not a manual toggle.** Anthropic requires a stable block
of at least 1,024 tokens before it will actually cache anything — `lib/cacheAdvisor.ts`
checks this on every request that includes `referenceContent` and only sends
`cache_control` when the block genuinely qualifies. Below that size, the request still runs
normally but is correctly billed as plain input, not cache-discounted. The Playground
includes a realistic ~1,100-token example knowledge base (a customer support policy
reference) so you can see a real cache write happen, not just a theoretical one.

Cache economics (`lib/pricing.ts`, `calculateCostWithCache`): a cache write costs 1.25x the
normal input rate, a cache read (hit) costs 0.1x — a 90% discount — because Anthropic
doesn't reprocess cached content. Mock mode can't observe real cache hits, so it reports the
block as a would-be write and labels itself `simulated: true` rather than faking a hit —
add `ANTHROPIC_API_KEY` to see real cache behavior on repeat calls within the 5-minute TTL.

A **batch cache savings calculator** on the Pricing page (`components/CacheCalculator.tsx`,
formulas in `lib/cacheAdvisor.ts`) lets you project cost with vs. without caching for any
batch shape — verified against a third-party worked example before being trusted (10k items
/ 200k stable tokens / Sonnet-class rates reproduces that source's $660.69 cached vs.
$6,060.00 uncached, 89.1% savings, exactly).

## Practicing structured prompting (reference only, not a pipeline feature)

The **Prompt examples** page includes a static XML-tag reference (`<context>`,
`<instructions>`, `<examples>`, `<input>`, `<format>`, `<thinking>`, `<answer>`) and shows a
few of the good prompts rewritten using that pattern by hand. This is educational content
for writing your own prompts well — not a live feature that auto-structures every request.
An earlier version of this project did auto-structure every request into fixed categories;
it was removed in favor of the simpler, more general `referenceContent` caching primitive
above, since automatic per-category structuring added real complexity (five hardcoded
categories, a category-detection heuristic, an optional LLM call to generate bespoke
structure) for a narrower benefit than just letting the caller decide what's genuinely
reusable.

## Effort-level routing, action-safety scanning, and subagent governance

Three governance features sourced from Anthropic's own prompting documentation for
Claude Opus 5 / Opus 4.8, not invented independently:

- **Effort-level routing** (`lib/router.ts`) — the router now picks an effort level
  (`low`/`medium`/`high`/`xhigh`/`max`) alongside a model tier. Anthropic's own guidance
  treats effort as a second, often more impactful cost lever than model choice alone: a
  cheap request doesn't always need a cheaper model, it often just needs lower effort on
  the same one. Sent via `output_config: { effort }` on Sonnet/Opus calls only — Haiku
  doesn't document effort support, so it's never sent there.
- **Destructive-action scanning** (`lib/actionSafety.ts`) — a scanner parallel to the DLP
  scanner but for a different risk category: irreversible or high-blast-radius actions
  (`rm -rf`, `git push --force`, `DROP TABLE`, `terraform destroy`) in agent responses,
  following Anthropic's own recommended pattern of confirming before destructive,
  hard-to-reverse, or externally-visible actions rather than executing them silently.
  Flags for review; this service doesn't execute the commands it observes.
- **Subagent spawn governance** (`lib/subagentGovernor.ts`) — deterministic depth,
  concurrency, and cumulative-budget caps on a tree of subagent requests, mirroring
  Anthropic's own real mechanism for this: `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`,
  `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS`, and the Agent SDK's `max_budget_usd`. A spawn
  that would exceed the tree's policy is blocked **before** any model call, the same
  "block before spending tokens" principle as the clarity check. Verified live: a chain of
  spawned requests correctly proceeds through depth 1, 2, 3, then is blocked at depth 4
  with zero tokens spent on the blocked call. Try it in the Playground — send a request,
  then use "Simulate subagent spawns" to watch the cap trigger for real.

## Compliance control mapping (`/compliance`)

The honest version of what the sales-demo "Mapped ✓" badges used to claim without backing. Every control maps a
specific, numbered requirement from SOC 2, ISO 42001, EU AI Act, NIST AI RMF, HIPAA, or GDPR to the exact file
that satisfies it, with a real status — `implemented`, `partial`, `gap`, or `requires_external_audit` — not a
decorative checkmark. See `lib/complianceControls.ts` for the full mapping and the reasoning behind each status.

**Hard boundary, worth internalizing**: this documents technical control *support*. It is not legal or
compliance advice, and it does not constitute certification — SOC 2 Type II and ISO 42001 both require an
accredited third-party auditor reviewing evidence over months, and no software can self-certify either one. A
real deployment should have this reviewed by qualified compliance counsel before it's shown to a customer or
regulator.

## Authentication

Real key management now lives at **/settings/keys**: generate a key (shown once, stored only
as a SHA-256 hash), list keys with last-used timestamps, revoke instantly with no server
restart. This is what a client actually gets when you provision them — see
`lib/apiKeys.ts`.

The old flat `API_KEYS` env var still works too, as a fallback/seed mechanism (comma-separated
`key:clientId` pairs), useful for CI or bootstrapping without going through the UI. Both
mechanisms feed the same `authenticate()` check in `lib/auth.ts`, and every event gets scoped
to the resulting `clientId` either way.

Leave everything unset for local dev — the app falls open to a single `demo-client` so the
Playground keeps working with zero setup. One important, tested behavior: **that fall-open
only applies if a key has never been created.** Revoking your last remaining key correctly
rejects requests rather than silently reopening the system — an earlier version of this
feature got that wrong (used "any active keys?" instead of "have keys ever existed?" to
decide), and the test suite caught it immediately; see
`hasAnyKeyRecordsEver()` in `lib/apiKeys.ts` for the fix and the reasoning.

**Key management itself has no access control by default** — set `ADMIN_KEY` in
`.env.local` before deploying `/settings/keys` anywhere reachable by anyone but you; see
`lib/adminAuth.ts`.

## What's intentionally simplified for this MVP

This is scoped down from the full product concept on purpose — being explicit about the gap
matters more than pretending it isn't there:

- **Storage** is now real Postgres (`lib/db.ts`, `lib/pgClient.ts`), not the flat JSON file
  this project started with — that file silently broke under concurrent writes and couldn't
  survive a serverless deployment's read-only filesystem at all. Verified directly against
  20 concurrent requests (20 rows landed, 20 distinct IDs — the exact failure mode the old
  approach was vulnerable to). Not yet done: connection pooling tuning for real production
  load, and ClickHouse for high-volume event ingestion if this ever needs to handle far more
  traffic than a single Postgres instance comfortably serves.
- **DLP** is regex pattern matching, not a context-aware ML classifier. It will miss
  paraphrased or unstructured sensitive data that a production DLP engine (Nightfall/Strac-style)
  would catch — see the accuracy gap discussed in `docs/product-context.md`.
- **Routing** is a hand-tuned heuristic, not a trained classifier or an evaluation-backed
  quality router. Legible and free, but not the highest-accuracy approach at scale.
- **API key auth is minimal** (`lib/auth.ts`) — a flat env var, no hashing, no rotation, no
  rate limiting. Real enough to demonstrate client-scoping, not real enough for production.
- **The Copilot connector runs on mock data by default.** The normalization logic and event
  pipeline are real, but the actual Microsoft Graph/Purview fetch requires an Azure AD app
  registration on a real M365 tenant with Copilot audit permissions — set
  `USE_MOCK_COPILOT_DATA=false` and `COPILOT_GRAPH_TOKEN` once you have that.
- **No multi-tenant billing, SSO, or full RBAC** — API keys give client isolation, not a full
  enterprise auth story.

## Why this shape

This MVP intentionally proves the riskiest and most differentiated part of the product
first — a clarity/optimizer stage that holds execution before tokens are spent — rather than
the token-tracking and DLP pieces alone, which are well-covered by existing tools
(Helicone, Langfuse, Nightfall, Strac, and others). See `docs/product-context.md` for the
fuller competitive analysis and phased roadmap this MVP is a slice of.

## Keeping pricing data current

Anthropic doesn't publish a pricing API — the rates in `lib/pricingConfig.json` come from
manually reading [the pricing docs page](https://platform.claude.com/docs/en/about-claude/pricing),
not from a live endpoint. This is deliberate, not a shortcut:

- **No official API exists to connect to.** Third-party trackers scrape the same docs page
  this project does; there's no first-party JSON source.
- **Live scraping in the app's request path would be a bad idea even if one existed.** It
  would put an external network call in the cost-calculation hot path (which should be
  instant), and a silent parsing failure on a docs-page redesign could produce wrong numbers
  with no error — worse than a static, dated snapshot.
- **The right pattern is an out-of-band refresh, not a live connection.** `lib/pricingConfig.json`
  is a checked-in snapshot with a `lastVerified` date and source URL, shown on the Pricing
  page. The app always reads this local file — fast, dependency-free, and honest about its
  own freshness.

To refresh it: either ask Claude directly ("check current Claude pricing and update
`lib/pricingConfig.json`"), or set up a monthly [Claude Cowork scheduled task](https://support.claude.com/en/articles/13854387-schedule-recurring-tasks-in-claude-cowork)
pointed at this file with an instruction like *"fetch the Anthropic pricing docs, compare
against `lib/pricingConfig.json`, and update it if anything changed."*

## Stack

Next.js 15 (App Router) + TypeScript + Tailwind, single repo, deployable on Vercel with no
external services required in mock mode.
