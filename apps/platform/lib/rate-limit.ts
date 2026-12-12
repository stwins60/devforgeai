/**
 * Fixed-window, in-memory limiter. Enough for a single instance; multiple replicas need a shared store
 * (see KNOWN_LIMITATIONS). Route handlers don't see the client IP without a trusted proxy, so login is
 * limited per account and the unauthenticated creation endpoints are limited globally.
 */
const buckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    if (buckets.size > 10_000) for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  b.count += 1;
  return b.count <= limit;
}

export function resetLimit(key: string): void {
  buckets.delete(key);
}
