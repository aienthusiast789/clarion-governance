/**
 * Small in-memory sliding-window limiter. It stops one address from hammering
 * the login form across many accounts (the per-account lockout only covers a
 * single email). Limits: counts live in this server process, so they reset on
 * redeploy and are not shared between instances. Fine for one instance; a
 * shared store such as Redis would replace it for a multi-instance rollout.
 */
const hits = new Map<string, number[]>();

export function rateLimit(key: string, max: number, windowMs: number): { ok: boolean; retryAfterSec: number } {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((windowMs - (now - recent[0])) / 1000)) };
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) {
    for (const [k, v] of hits) if (v.every((t) => now - t >= windowMs)) hits.delete(k);
  }
  return { ok: true, retryAfterSec: 0 };
}

export function resetRateLimits(): void {
  hits.clear();
}
