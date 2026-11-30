import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST as processPOST } from "@/app/api/process/route";
import { POST as checkPOST } from "@/app/api/check/route";
import { POST as reportPOST } from "@/app/api/report/route";
import * as dlp from "@/lib/dlp";
import { applyPiiGate } from "@/lib/piiGate";
import { getPool } from "@/lib/pgClient";
import { postRequest } from "../helpers";

const EMAIL = "john.smith@example.com";
const PHONE = "415-555-0182";
const TICKET = `Summarize this support ticket: customer John Smith, email ${EMAIL}, phone ${PHONE}, says his last invoice was wrong.`;
// No heuristic rule matches this, so the clarity stage asks the (stubbed) LLM judge.
const JUDGE_PROMPT = `Why was the invoice for ${EMAIL} wrong?`;

let sent: string[] = [];

beforeEach(() => {
  sent = [];
  process.env.ANTHROPIC_API_KEY = "fake-test-key";
  // Fake model: records every outbound body. Nothing leaves the machine.
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    sent.push(init.body);
    const text = init.body.includes("You check whether a user request") ? '{"ambiguous":false,"reason":"ok"}' : "Summary done.";
    return new Response(JSON.stringify({ content: [{ type: "text", text }], usage: { input_tokens: 10, output_tokens: 5 } }));
  });
});
afterEach(() => {
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.CLARION_PII_MODE;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const run = async (handler: (req: Parameters<typeof processPOST>[0]) => Promise<Response>, body: Record<string, unknown>) =>
  (await handler(postRequest("/api/x", { agentId: "a1", source: "custom_agent", ...body }))).json();

/** Every row of every table, as one string. */
async function databaseDump() {
  const tables = await getPool().query("SELECT tablename FROM pg_tables WHERE schemaname='public'");
  let dump = "";
  for (const { tablename } of tables.rows) {
    const rows = await getPool().query(`SELECT row_to_json(t)::text AS j FROM "${tablename}" t`);
    dump += rows.rows.map((r) => r.j).join("\n");
  }
  return dump;
}
const expectNoRawValues = (s: string) => {
  expect(s).not.toContain(EMAIL);
  expect(s).not.toContain(PHONE);
};

describe("pre-model data gate", () => {
  it("control: in flag mode the stub does receive the raw values", async () => {
    process.env.CLARION_PII_MODE = "flag";
    const data = await run(processPOST, { prompt: TICKET });
    expect(data.status).toBe("completed");
    expect(sent.join()).toContain(EMAIL);
  });

  for (const [name, handler] of [["gateway", processPOST], ["pre-flight", checkPOST]] as const) {
    it(`${name}: block is the default, makes no model call and saves no raw values`, async () => {
      for (const prompt of [TICKET, JUDGE_PROMPT]) {
        expect((await run(handler, { prompt })).status).toBe("data_blocked");
      }
      expect(sent).toHaveLength(0);
      const dump = await databaseDump();
      expect(dump).toContain("data was detected");
      expectNoRawValues(dump);
    });
  }

  it("block: reference content is checked too", async () => {
    const data = await run(processPOST, { prompt: "Summarize the attached policy document into three clear takeaways for the team", referenceContent: `Contact ${EMAIL}` });
    expect(data.status).toBe("data_blocked");
    expect(sent).toHaveLength(0);
  });

  it("an unrecognized mode falls back to block", async () => {
    process.env.CLARION_PII_MODE = "redcat";
    expect((await run(processPOST, { prompt: TICKET })).status).toBe("data_blocked");
    expect(sent).toHaveLength(0);
  });

  it("the request cannot choose its own mode", async () => {
    expect((await run(processPOST, { prompt: TICKET, dataGate: "flag", piiMode: "flag" })).status).toBe("data_blocked");
    expect(sent).toHaveLength(0);
  });

  it("redact: judge and main call get placeholders only; nothing raw is saved", async () => {
    process.env.CLARION_PII_MODE = "redact";
    for (const prompt of [TICKET, JUDGE_PROMPT]) {
      expect((await run(processPOST, { prompt })).status).toBe("completed");
    }
    expect(sent.length).toBeGreaterThanOrEqual(3); // includes the judge call
    expect(sent.join()).toContain("[REDACTED:email]");
    expectNoRawValues(sent.join());
    expectNoRawValues(await databaseDump());
  });

  it("redact: cached reference-content path is clean", async () => {
    process.env.CLARION_PII_MODE = "redact";
    const data = await run(processPOST, { prompt: TICKET, referenceContent: `Escalations go to ${EMAIL} or ${PHONE}.` });
    expect(data.status).toBe("completed");
    expectNoRawValues(sent.join());
    expectNoRawValues(await databaseDump());
    expect(data.event.flags.length).toBeGreaterThan(0);
  });

  it("redact: pre-flight returns a redacted prompt", async () => {
    process.env.CLARION_PII_MODE = "redact";
    const data = await run(checkPOST, { prompt: TICKET });
    expect(data.status).toBe("proceed");
    expectNoRawValues(JSON.stringify(data));
  });

  it("client-reported calls are redacted before saving", async () => {
    const data = await run(reportPOST, { requestToken: "11111111-1111-4111-8111-111111111111", model: "m", tier: "haiku", prompt: TICKET, response: `Call ${PHONE}`, inputTokens: 1, outputTokens: 1 });
    expect(data.status).toBe("logged");
    expectNoRawValues(await databaseDump());
  });

  it("fails closed: a gate error means no model call", async () => {
    process.env.CLARION_PII_MODE = "redact";
    vi.spyOn(dlp, "redactSensitiveData").mockImplementation(() => { throw new Error("boom"); });
    await expect(run(processPOST, { prompt: TICKET })).rejects.toThrow("boom");
    expect(sent).toHaveLength(0);
  });

  it("redaction is stable if run twice (needed for approval resume)", () => {
    process.env.CLARION_PII_MODE = "redact";
    const once = applyPiiGate(TICKET);
    if (!once.allowed) throw new Error("unexpected");
    const twice = applyPiiGate(once.prompt);
    expect(twice.allowed && twice.prompt).toBe(once.prompt);
  });

  it("catches hyphenated API keys", () => {
    expect(applyPiiGate("key sk-ant-api03-FAKEfake_FAKE-fake1234567890").allowed).toBe(false);
  });

  const CRITICAL: [string, string][] = [
    ["ssn", "Check the file for SSN 000-12-3456"],
    ["bank_account", "Refund her checking account 000123456789"],
    ["bank_account", "Account number: 0001234567, please verify"],
    ["bank_account", "The routing number is 000000000"],
    ["bank_account", "Wire it to IBAN GB00 TEST 0000 0000 0000 00"],
    ["credit_card", "She paid with card 4111 1111 1111 1111"],
    ["api_key", "key sk-ant-api03-FAKEfake_FAKE-fake1234567890"],
    ["aws_key", "key AKIAABCDEFGHIJKLMNOP"],
  ];

  it("redact: critical data stops the request, with no model call and nothing raw saved", async () => {
    process.env.CLARION_PII_MODE = "redact";
    for (const [category, text] of CRITICAL) {
      const gate = applyPiiGate(text);
      expect(gate.allowed, text).toBe(false);
      expect(gate.flags.map((f) => f.category), text).toContain(category);
      expect(applyPiiGate("Summarize the attached file", text).allowed, text).toBe(false);
    }
    const prompt = `Draft a reply to ${EMAIL}. Her SSN is 000-12-3456 and her checking account is 000123456789.`;
    for (const handler of [processPOST, checkPOST]) {
      expect((await run(handler, { prompt })).status).toBe("data_blocked");
    }
    expect(sent).toHaveLength(0);
    const dump = await databaseDump();
    for (const raw of [EMAIL, "000-12-3456", "000123456789"]) expect(dump).not.toContain(raw);
  });

  it("redact: client-reported bank details are masked before saving", async () => {
    process.env.CLARION_PII_MODE = "redact";
    await run(reportPOST, { requestToken: "22222222-2222-4222-8222-222222222222", model: "m", tier: "haiku", prompt: "Her checking account is 000123456789", response: "Routing number 000000000", inputTokens: 1, outputTokens: 1 });
    const dump = await databaseDump();
    expect(dump).toContain("[REDACTED:bank_account]");
    expect(dump).not.toContain("000123456789");
    expect(dump).not.toContain("000000000 ");
  });

  it("ordinary wording about accounts is not treated as bank details", () => {
    for (const text of ["Close the account after 30 days", "We opened 2500000 accounts last year", "What is a routing number?", "Order number 12345678 never arrived"]) {
      expect(applyPiiGate(text).allowed, text).toBe(true);
    }
  });

  it("known gap: an unlabelled account number is not detected", () => {
    expect(applyPiiGate("Send the refund to 00012345678").allowed).toBe(true);
  });

  it("known gap: names are not detected", () => {
    expect(applyPiiGate("Summarize the complaint from John Smith").allowed).toBe(true);
  });
});
