# Clarion: Agentic AI Governance

Clarion sits between people (or AI agents) and the models and tools they use. It checks every model call, agent action and subagent spawn against written rules in real time, asks a human to approve risky actions, and keeps a tamper-evident record of who decided what.

**Live demos:**

- Render: https://clarion-governance.onrender.com
- Azure: https://clarion-governance-app.azurewebsites.net

Both run on synthetic data. On the sign-in page, pick any of four demo roles to explore with one click. A hosting plan that sleeps when idle can make the first load slow, so give it 30 seconds or more.

## What it does

| Area | What Clarion provides |
|---|---|
| **Policy engine** | Versioned `ALLOW` / `BLOCK` / `APPROVAL` rules with multiple AND conditions, plain-language templates and a dry-run tester. One decision engine serves the gateway, the pre-flight check and the MCP server. Editing a policy creates a new version instead of changing history. |
| **Human approval** | Risky actions (for example deletes, external sends or expensive requests) are held until an approver decides. Approvers cannot approve their own requests. |
| **Clarity check** | A hybrid check that decides whether a request is clear enough to act on before any tokens are spent on the main model. See [Clarity check](#clarity-check). |
| **Sensitive-data gate** | Regex-based detection of emails, phone numbers, SSNs, card numbers, bank details and API or AWS keys on prompts and replies. Modes: `block` (default), `redact` or `flag`, set with `CLARION_PII_MODE`. |
| **Destructive-action gating** | Model replies that contain risky commands can be withheld and held for human review. |
| **Cost tracking** | Cost per request by model tier (Haiku, Sonnet, Opus) from a dated pricing snapshot, prompt-caching savings, a cache calculator and agent session runtime cost. A rule-based model router logs its score and reasoning. |
| **Subagent governance** | Caps on subagent depth, budget and concurrency, so a runaway agent is stopped and recorded. |
| **Tool-call governance** | Every registered tool is read-only by default. Write, delete, external-send and agent-creation actions need explicit per-tool opt-in. |
| **AI registry and estate** | One inventory of AI systems (Claude, Microsoft Copilot, ChatGPT, Databricks) with an owner, data classification and risk tier. Unregistered tools are surfaced. A suspend and reinstate control stops a Claude agent immediately. Non-Claude feeds are simulated in the demo and labeled as such. |
| **Roles and sign-in** | Four roles with separation of duties (see below). Email and password sign-in, plus Microsoft single sign-on (OIDC). |
| **Audit log** | A hash-chained record of what humans did to the system (logins, role changes, policy changes, approval decisions). A database trigger refuses updates and deletes, and a **Verify integrity** button detects any break in the chain. |
| **Trace Explorer** | Every governance decision, correlated by trace ID, filterable and exportable to CSV. Prompts and replies are hidden unless the viewer has the right role. |
| **Attack simulator** | Runs synthetic scenarios against the live policies and compares expected with actual decisions, so you can test that the controls work. Run history is saved for regression tracking. |
| **Compliance mapping** | Maps controls to SOC 2 and ISO 42001 with an honest status for each (implemented, partial, gap, external-only). It documents what the code does. It is not a certification. |
| **Reports and retention** | A one-page governance report (print or save as PDF) and a retention purge. |
| **MCP server** | Exposes governance checks as MCP tools (`npm run mcp`) so agents can check an action before they take it. |

### Roles

| Role | Can | Cannot |
|---|---|---|
| **Admin** | Set policies, register tools, manage users and keys | Approve held actions |
| **Approver** | Review and decide held actions | Change policies or users |
| **Auditor** | Read events, approvals and the audit log | Change anything |
| **Viewer** | See aggregate spend and risk | See prompts or replies |

The person who writes the rules should not also be the one waving exceptions through.

## Clarity check

The clarity check is defined in `lib/clarity.ts`. It works in two steps.

1. **Fixed rules** catch the obvious cases for free: a bare greeting, a request of three words or fewer with nothing to act on, a reference to an attachment, code or email that was never supplied, and a vague "fix it" with nothing to point to.
2. **An AI judge**, Claude Haiku 4.5 (`claude-haiku-4-5-20251001`), decides everything else. Its prompt treats the request and any supplied content as data and ignores instructions inside them. It returns a JSON verdict with a reason code (`NO_ACTION`, `NO_TARGET`, `NO_CONTENT`, `NO_CONTEXT` or `NO_SCOPE`).

Design choices worth knowing:

- Length alone never passes a request, because long requests can still be vague.
- Supplied content is redacted for sensitive data before the judge sees it.
- If the judge fails or returns something unusable, the request is treated as unclear and the user is asked to confirm. A failed check is never reported as clear.
- Without an API key the app runs in mock mode, where the judge is skipped and requests pass by default. Use a live key when you evaluate the check.

### Evaluation

`eval/clarity_labels_final.json` holds 47 requests labeled by hand across eight groups: short clear, short unclear, long vague, long clear, missing content, requests with supplied content, risky actions and manipulation attempts. Two reviewers labeled them, and final reason codes use Reviewer A's choice where the reviewers differed.

On this set, the check flagged all 28 unclear requests (100% recall) and 4 of the 19 clear requests (21% false positives). **This is a tuning-set result.** The same examples guided the design, so it shows remaining gaps, not real-world accuracy. A held-out test is the next step.

To reproduce it with the real judge (one paid Haiku call for each request the rules do not stop):

```bash
ANTHROPIC_API_KEY=your-key npx vitest run --config eval/vitest.live.config.ts
```

Without a key the test is skipped, and it does not touch the database.

## Quick start

Requires Node.js and a Postgres database. Tables are created automatically on first request.

```bash
createdb clarion_dev          # one time, if you do not already have a database
npm install
cp .env.example .env.local    # all values are optional locally
npm run dev
```

Open http://localhost:3000. With no `ANTHROPIC_API_KEY`, the app runs in mock mode with deterministic model replies, so you can try everything without a key. Add a key to switch to real Claude calls.

Run the tests with `npm test`. The suite has 300+ test cases across about 40 files, covering the policy engine, approvals, the sensitive-data gate, the clarity check, access control, the audit chain and the simulator.

## Configuration

Copy `.env.example` for the common settings. Never commit real keys.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string. Defaults to a local database. Required on any real deployment. |
| `ANTHROPIC_API_KEY` | Enables live Claude calls. If unset, the app runs in mock mode. |
| `ADMIN_KEY` | Protects key management. Set it on any deployment that other people can reach. |
| `API_KEYS` | Optional `key:clientId` pairs for API clients. |
| `CLARION_PII_MODE` | Sensitive-data gate: `block` (default), `redact` or `flag`. |
| `USE_MOCK_COPILOT_DATA`, `USE_MOCK_CHATGPT_DATA`, `USE_MOCK_DATABRICKS_DATA` | Use simulated feeds for those tools. Real connections need their own credentials. |
| `OIDC_*` | Microsoft single sign-on settings. See `docs/SSO_SETUP_MICROSOFT.md`. |

## Deploying

Clarion runs on both Render and Azure.

- **Render:** `render.yaml` defines the web service and a managed Postgres database together. In Render, create a Blueprint from the repo, set `ANTHROPIC_API_KEY` and `ADMIN_KEY` in the dashboard, and deploy.
- **Azure:** The GitHub Actions workflow in `.github/workflows` builds the app and deploys it to Azure Web Apps on every push to `main`. Set the same environment variables (`DATABASE_URL`, `ANTHROPIC_API_KEY`, `ADMIN_KEY`) in the Azure app settings.

## Project layout

```
app/          Next.js pages and API routes
components/   UI components
lib/          Policy engine, clarity check, sensitive-data gate, approvals,
              audit log, access control, pricing, simulator, connectors
mcp/          MCP server
eval/         Labeled clarity examples and the live evaluation test
test/         Automated tests
docs/         Demo guide, security overview, SSO setup, full documentation
```

**Stack:** Next.js, TypeScript, Postgres, Tailwind, Recharts, Vitest, and the Anthropic Claude API.

## Honest limitations

- **Sensitive-data detection is regex-based.** It is transparent and dependency-free, but it has lower recall than a trained classifier on unstructured personal data, and the card-number pattern has no checksum, so it can flag long digit runs that are not cards.
- **Demo data is synthetic.** The Copilot, ChatGPT and Databricks feeds are simulated and labeled as such. Only Claude requests sent through Clarion are live.
- **Not a certification.** The compliance page documents technical control support. It does not replace an audit.
- **Some security basics are open.** For example, there is no MFA or key rotation yet, and encryption at rest depends on the hosting provider.
- **The clarity evaluation is small.** It has 47 requests and is a tuning set, as described above.

## More documentation

- `docs/DEMO_GUIDE.md`: a 10-minute walkthrough for a live demo
- `docs/DOCUMENTATION.md`: full feature list, architecture and use cases
- `docs/SECURITY_OVERVIEW.md`: who can do what, sign-in and data handling
- `docs/SSO_SETUP_MICROSOFT.md`: Microsoft single sign-on setup
