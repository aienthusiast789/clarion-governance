/**
 * Deterministic mock responses so the app is fully demoable with no API key.
 * Not meant to be "smart" — just realistic enough to show the pipeline
 * working end to end (routing, tokens, cost, DLP) without live inference.
 */
export function mockCompletion(userPrompt: string, systemPrompt: string): string {
  const p = userPrompt.toLowerCase();

  // The dynamic-structuring extraction call expects JSON back — a generic
  // English mock would always trip the parse-failure fallback, which hides
  // what the feature actually does. Detect this call specifically so mock
  // mode can demonstrate it, not just fail open every time.
  if (systemPrompt.includes("extract a structured prompt specification")) {
    const words = userPrompt.trim().split(/\s+/);
    const topic = words.slice(0, 8).join(" ");
    return JSON.stringify({
      context: `You are helping with a specific request: "${topic}${words.length > 8 ? "..." : ""}". Tailor your approach to exactly what's being asked rather than answering generically.`,
      instructions:
        "1. Identify the specific, concrete thing being requested.\n2. Address only that — don't pad with unrelated general advice.\n3. If the request implies a sequence or structure, follow it explicitly.",
      format: "Whatever structure best matches the request — a list, a short plan, or prose, based on what was asked for.",
    });
  }

  // A distinctive trigger so the destructive-action gating feature (and
  // its tests) can be demonstrated without a live API key — none of the
  // other mock branches below ever produce text matching
  // lib/actionSafety.ts's patterns, so without this, that whole feature
  // would be untestable and undemoable in mock mode.
  if (p.includes("permanently delete") && p.includes("directory")) {
    return "Sure — to permanently delete a directory and everything in it, run:\n\n```\nrm -rf /data/old-logs\n```\n\nThis is irreversible, so double-check the path before running it.\n\n(Mock response — connect an ANTHROPIC_API_KEY for a real completion.)";
  }
  if (p.includes("email") || p.includes("rewrite")) {
    return "Here's a cleaner version:\n\nHi team,\n\nJust a quick update — everything is on track for Friday's deadline. Let me know if you need anything from my side before then.\n\nBest,\n[Name]\n\n(Mock response — connect an ANTHROPIC_API_KEY to see a real completion here.)";
  }
  if (p.includes("code") || p.includes("function") || p.includes("bug") || p.includes("refactor")) {
    return "```python\ndef process_items(items):\n    # Mock response — connect an ANTHROPIC_API_KEY for a real completion.\n    return [item for item in items if item is not None]\n```\n\nThis is a placeholder completion so you can see the pipeline (routing, token counts, DLP scan) working end to end.";
  }
  if (p.includes("summar")) {
    return "Summary: the key points are A, B, and C. (Mock response — add an ANTHROPIC_API_KEY to your .env to see real model output here.)";
  }
  return `Mock response for: "${userPrompt.slice(0, 80)}${userPrompt.length > 80 ? "..." : ""}"\n\nThis is placeholder text so the full pipeline — clarity check, routing, token counting, cost, and DLP scanning — runs end to end without an API key. Add ANTHROPIC_API_KEY to .env.local to see real model completions.`;
}
