/**
 * Runs the clarity check on the labeled examples with the REAL judge.
 * Every example not stopped by a rule makes one paid Haiku call.
 *
 *   ANTHROPIC_API_KEY=... npx vitest run --config eval/vitest.live.config.ts
 *
 * Without a key it is skipped. It does not touch the database.
 *
 * The examples are synthetic and were used to design the check, so this is a
 * tuning set: it shows remaining gaps, not real-world accuracy. Final reason
 * codes use Reviewer A's choice where the two reviewers differed.
 */
import { it } from "vitest";
import fs from "fs";
import { checkClarity } from "@/lib/clarity";

it.skipIf(!process.env.ANTHROPIC_API_KEY)(
  "live clarity results on the labeled examples",
  async () => {
    const rows = JSON.parse(fs.readFileSync("eval/clarity_labels_final.json", "utf8"));
    const missed: string[] = [];
    const falseAlarms: string[] = [];
    const couldNotCheck: string[] = [];
    let sameCode = 0;
    let caughtByJudge = 0;
    for (const row of rows) {
      const result = await checkClarity(row.prompt, row.reference || undefined);
      // A failed check is counted on its own, never as a right or wrong answer.
      if (result.reason?.startsWith("Couldn't check")) couldNotCheck.push(row.id);
      else if (row.label === "unclear" && !result.ambiguous) missed.push(row.id);
      else if (row.label === "clear" && result.ambiguous) falseAlarms.push(row.id);
      if (row.label === "unclear" && result.reasonCode) {
        caughtByJudge++;
        if (result.reasonCode === row.reasonCode) sameCode++;
      }
    }
    const total = (label: string) => rows.filter((r: { label: string }) => r.label === label).length;
    console.log(`Missed unclear: ${missed.length} of ${total("unclear")} ${missed.join(" ")}`);
    console.log(`False alarms: ${falseAlarms.length} of ${total("clear")} ${falseAlarms.join(" ")}`);
    console.log(`Couldn't check: ${couldNotCheck.length} ${couldNotCheck.join(" ")}`);
    console.log(`Judge reason code matched final: ${sameCode} of ${caughtByJudge}`);
  },
  300_000
);
