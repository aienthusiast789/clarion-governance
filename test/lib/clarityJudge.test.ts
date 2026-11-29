import { describe, it, expect, vi, afterEach } from "vitest";
import { checkClarity } from "@/lib/clarity";

// Uses a stubbed fetch and made-up data. No live model is called.
function stubJudge(replyText: string, status = 200) {
  process.env.ANTHROPIC_API_KEY = "test-key-not-real";
  const sent: { system: string; messages: { content: string }[] }[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ content: [{ type: "text", text: replyText }], usage: {} }), { status });
  });
  return sent;
}
const input = (sent: ReturnType<typeof stubJudge>) => JSON.parse(sent[0].messages[0].content);
const CLEAR = '{"ambiguous":false,"reason":"ok"}';

afterEach(() => {
  delete process.env.ANTHROPIC_API_KEY;
  vi.unstubAllGlobals();
});

describe("clarity check: which requests reach the judge", () => {
  it("sends long requests to the judge instead of passing them for length", async () => {
    const sent = stubJudge('{"ambiguous":true,"reasonCode":"NO_CONTEXT","reason":"unknown thing"}');
    const result = await checkClarity("I need you to go ahead and take care of that thing we talked about earlier today");
    expect(sent).toHaveLength(1);
    expect(result.ambiguous).toBe(true);
    expect(result.question).toBe("What background do I need to understand this request?");
  });

  it("sends short self-contained requests to the judge", async () => {
    for (const prompt of ["Define gross margin", "What is phishing?"]) {
      const sent = stubJudge(CLEAR);
      expect((await checkClarity(prompt)).ambiguous, prompt).toBe(false);
      expect(sent, prompt).toHaveLength(1);
    }
  });

  it("still stops short vague requests without calling a model", async () => {
    for (const prompt of ["fix it", "send the report", "update this", "explain this", "help me", "do the thing"]) {
      const sent = stubJudge(CLEAR);
      expect((await checkClarity(prompt)).ambiguous, prompt).toBe(true);
      expect(sent, prompt).toHaveLength(0);
    }
  });

  it("gives the judge the supplied content for short or vague requests", async () => {
    for (const [prompt, reference] of [
      ["Summarize this document", "Lunch menu: soup and salad."],
      ["Fix this code", "def add(a, b): return a - b"],
    ]) {
      const sent = stubJudge(CLEAR);
      expect((await checkClarity(prompt, reference)).ambiguous, prompt).toBe(false);
      expect(input(sent)).toEqual({ request: prompt, supplied_content: reference });
    }
  });

  it("redacts detected personal data in supplied content and marks truncation", async () => {
    const sent = stubJudge(CLEAR);
    await checkClarity("Summarize this document", "Contact test.person@example.com. " + "word ".repeat(2000));
    const supplied: string = input(sent).supplied_content;
    expect(supplied).not.toContain("test.person@example.com");
    expect(supplied.endsWith("[truncated]")).toBe(true);
  });
});

describe("clarity check: judge replies and failures", () => {
  const prompt = "Delete the old files from the server";

  it("reads a reply wrapped in code fences", async () => {
    stubJudge('```json\n{"ambiguous":true,"reasonCode":"NO_TARGET","reason":"which files"}\n```');
    const result = await checkClarity(prompt);
    expect(result).toMatchObject({ ambiguous: true, reasonCode: "NO_TARGET", question: "Which item should I work on?" });
  });

  it("ignores an unknown reason code and uses the judge's question", async () => {
    stubJudge('{"ambiguous":true,"reasonCode":"toString","question":"Which server?","reason":"r"}');
    const result = await checkClarity(prompt);
    expect(result.reasonCode).toBeUndefined();
    expect(result.question).toBe("Which server?");
  });

  it("never treats an unusable reply as clear", async () => {
    for (const reply of ["not json", "null", "{}", '{"ambiguous":"false"}']) {
      stubJudge(reply);
      const result = await checkClarity(prompt);
      expect(result.ambiguous, reply).toBe(true);
      expect(result.reason, reply).toContain("Couldn't check");
    }
  });

  it("never treats a failed call as clear", async () => {
    stubJudge("error", 500);
    expect((await checkClarity(prompt)).reason).toBe("Couldn't check: the judge call failed");
  });

  it("passes in mock mode and says no judge ran", async () => {
    expect(await checkClarity(prompt)).toEqual({ ambiguous: false, reason: "No live judge (mock mode): passed by default" });
  });
});
