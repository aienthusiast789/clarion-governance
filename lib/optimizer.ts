/**
 * Structural prompt optimization: cleans up whitespace and adds light
 * framing so the downstream model gets a well-formed instruction, without
 * spending an extra API call on every request. This is the "silent
 * rewrite" half of the clarity/optimizer stage — the "ask a question"
 * half lives in clarity.ts. A fuller version would run a text-gradient or
 * few-shot optimizer per request (see the "five axes of agent
 * optimization" research) — this MVP keeps it deterministic and free.
 */
export function optimizePrompt(prompt: string): { optimized: string; changed: boolean } {
  let optimized = prompt.trim().replace(/\s+/g, " ");
  let changed = optimized !== prompt;

  const looksLikeBareCommand = optimized.length < 60 && !/[.?!]$/.test(optimized);
  if (looksLikeBareCommand) {
    optimized = `${optimized}. Be specific and complete in the response.`;
    changed = true;
  }

  return { optimized, changed };
}
