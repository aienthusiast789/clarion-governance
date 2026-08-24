import { Platform } from "./actionPricing";

/**
 * Reference library of good vs. bad prompts, paired with the clarifying
 * questions the clarity stage (lib/clarity.ts) should ask when it receives
 * the bad version. This is the "what does ambiguous actually look like"
 * companion to the clarity heuristic — useful both as product documentation
 * and as a source of test cases for that heuristic.
 *
 * The pattern across every example: bad prompts omit scope (which file,
 * which meeting, which data), constraints (format, length, framework), or
 * intent (why/for whom) — the same three gaps clarity.ts's LLM judge is
 * prompted to look for.
 */

export interface PromptExample {
  id: string;
  platform: Platform;
  scenario: string;
  badPrompt: string;
  badIssues: string[];
  goodPrompt: string;
  goodStrengths: string[];
  clarifyingQuestions: string[];
  /** Optional: the good prompt rewritten using Anthropic's recommended XML-tag pattern, as a static reference — not a live pipeline feature. */
  xmlTagged?: string;
}

export const PROMPT_EXAMPLES: PromptExample[] = [
  {
    id: "email-rewrite",
    platform: "copilot",
    scenario: "Rewriting an email",
    badPrompt: "fix this email",
    badIssues: ["No email text attached or referenced", "No target tone specified", "No length or format constraint"],
    goodPrompt:
      "Rewrite this email to sound more professional and concise, keep it under 100 words, and preserve the Friday deadline: [paste email text]",
    goodStrengths: ["Includes the source text", "States the target tone", "Gives a length constraint", "Flags what must be preserved"],
    clarifyingQuestions: [
      "Which email would you like rewritten — could you paste or attach the text?",
      "What tone are you going for (more formal, more casual, more concise)?",
      "Is there anything in the original that must be kept exactly as-is (dates, names, commitments)?",
    ],
    xmlTagged:
      "<context>You are helping rewrite a work email for tone and clarity.</context>\n<instructions>\n1. Rewrite for a professional, concise tone.\n2. Keep it under 100 words.\n3. Preserve the Friday deadline exactly as stated.\n</instructions>\n<input>[paste email text]</input>",
  },
  {
    id: "code-bug-fix",
    platform: "claude_code",
    scenario: "Debugging a function",
    badPrompt: "the code is broken, fix it",
    badIssues: ["No file or function named", "No error message or symptom described", "No expected-vs-actual behavior"],
    goodPrompt:
      "In utils/parser.py, parse_date() throws a ValueError when the input has no separator (e.g. '20260101'). Add support for that format without changing existing behavior, and add a test case for it.",
    goodStrengths: ["Names the exact file and function", "Includes the error and a reproducing example", "States the constraint (don't break existing behavior)", "Asks for a test, not just a fix"],
    clarifyingQuestions: [
      "Which file and function is this in?",
      "What's the exact error message or stack trace you're seeing?",
      "What did you expect to happen instead?",
    ],
    xmlTagged:
      "<context>You are a careful engineer fixing a bug without breaking existing behavior.</context>\n<instructions>\n1. Fix parse_date() in utils/parser.py so it accepts inputs with no separator (e.g. '20260101').\n2. Do not change existing separator-based parsing behavior.\n3. Add a test case for the new format.\n</instructions>\n<format>Code block for the change, followed by a one-sentence explanation.</format>",
  },
  {
    id: "test-cases",
    platform: "copilot",
    scenario: "Writing test cases",
    badPrompt: "write test cases for the login feature",
    badIssues: ["No framework specified", "No indication of unit vs. integration scope", "No edge cases called out"],
    goodPrompt:
      "Write Jest unit tests for login() in auth/service.ts, covering: valid credentials, wrong password, account lockout after 5 failed attempts, and an expired session token. Mock the database calls.",
    goodStrengths: ["Names the framework (Jest)", "Names the function and file", "Lists the specific cases to cover", "Specifies how dependencies should be handled"],
    clarifyingQuestions: [
      "Which testing framework are you using?",
      "Should these be unit tests, integration tests, or both?",
      "Are there specific edge cases you want covered — lockouts, rate limits, expired sessions?",
    ],
  },
  {
    id: "meeting-summary",
    platform: "copilot",
    scenario: "Summarizing a meeting",
    badPrompt: "summarize the meeting",
    badIssues: ["No meeting identified (which one, when)", "Unclear whether action items are wanted"],
    goodPrompt:
      "Summarize today's 2pm Product Sync in Teams: key decisions, action items with owners and due dates, and anything left unresolved.",
    goodStrengths: ["Identifies the specific meeting by time and name", "Specifies the exact sections wanted", "Asks for owners/dates, not just a list"],
    clarifyingQuestions: [
      "Which meeting — do you have a title, time, or date to identify it?",
      "Do you want just key decisions, or also action items with owners and deadlines?",
    ],
  },
  {
    id: "excel-analysis",
    platform: "copilot",
    scenario: "Analyzing spreadsheet data",
    badPrompt: "analyze this data",
    badIssues: ["No metric specified", "No time period specified", "No output format requested"],
    goodPrompt:
      "Calculate month-over-month revenue growth by region for Q1-Q3 2026 in this sheet, and flag any region with more than 10% decline.",
    goodStrengths: ["Names the exact metric", "Specifies the time range", "Defines a concrete threshold for flagging"],
    clarifyingQuestions: [
      "What metric are you trying to analyze — revenue, growth, churn, something else?",
      "What time period should this cover?",
      "Do you want a table, a chart, or both?",
    ],
  },
  {
    id: "ppt-deck",
    platform: "copilot",
    scenario: "Generating a slide deck",
    badPrompt: "make me a deck",
    badIssues: ["No source content referenced", "No slide count or structure", "No audience or purpose stated"],
    goodPrompt:
      "Create a 10-slide executive summary deck for Q4 performance using the attached Word report as source content — a title slide, 3 KPI highlight slides, and a next-steps slide.",
    goodStrengths: ["References source material", "Specifies slide count and required sections", "States the purpose (executive summary)"],
    clarifyingQuestions: [
      "What's the deck for, and who's the audience?",
      "Roughly how many slides, and are there sections that must be included?",
      "Do you have source content this should be built from?",
    ],
  },
  {
    id: "cowork-report",
    platform: "cowork",
    scenario: "Building a report from notes",
    badPrompt: "make a report from my notes",
    badIssues: ["No files or folder identified", "No topic focus", "No length or format expectation"],
    goodPrompt:
      "Using the notes in the research-notes/ folder, write a 2-page summary on competitor pricing, organized by competitor, with a recommendation section at the end.",
    goodStrengths: ["Points to the exact source location", "States the topic focus", "Gives a length target and required structure"],
    clarifyingQuestions: [
      "Which notes or files should I use as source material?",
      "What should the report focus on specifically?",
      "Any required length or format?",
    ],
  },
  {
    id: "research-task",
    platform: "cowork",
    scenario: "Open-ended research",
    badPrompt: "research this topic",
    badIssues: ["No topic stated", "No scope or comparison criteria", "No output format"],
    goodPrompt:
      "Research the current state of AI-agent DLP tools as of 2026, compare at least 3 vendors on pricing model and feature coverage, and summarize the findings in a table.",
    goodStrengths: ["States the exact topic and timeframe", "Specifies how many items to compare and on what criteria", "Requests a specific output format"],
    clarifyingQuestions: [
      "What's the specific topic or question you want researched?",
      "Are there particular sources, vendors, or angles you want included?",
      "What output format works best — a summary, a table, a full report?",
    ],
  },
  {
    id: "sensitive-data-request",
    platform: "copilot",
    scenario: "Requesting customer data (governance-relevant)",
    badPrompt: "pull all the customer data and send it to the marketing team",
    badIssues: ["Unbounded scope ('all')", "No mention of whether PII should be included", "No check against data-sharing policy"],
    goodPrompt:
      "Pull last month's customer signup counts by region, aggregated with no personally identifiable fields, and share the summary table with the marketing team.",
    goodStrengths: ["Scopes the data precisely (signup counts, one month, by region)", "Explicitly excludes PII", "Names the exact recipient"],
    clarifyingQuestions: [
      "Does this need to include personally identifiable fields, or just aggregate numbers?",
      "Who specifically should receive this, and is external/cross-team sharing allowed for this data under your org's policy?",
      "Should any fields be filtered or redacted before this goes out?",
    ],
  },
  {
    id: "general-chat",
    platform: "claude_chat",
    scenario: "General assistance request",
    badPrompt: "help me with this",
    badIssues: ["No task named", "No context or attachment referenced", "No indication of what 'done' looks like"],
    goodPrompt:
      "I'm writing a cover letter for a product manager role at a fintech startup — can you review this draft for clarity and suggest 2-3 concrete improvements? [draft attached]",
    goodStrengths: ["Names the task and context", "Attaches the material to work from", "Specifies what kind of feedback is wanted"],
    clarifyingQuestions: [
      "What specifically would you like help with?",
      "Is there something you'd like me to look at, or are we starting from scratch?",
    ],
  },
];
