// A small per-caller throttle for the public (no sign-in) endpoints. It lives in the function's memory, so it slows a
// single guesser down but isn't shared between server instances: a speed bump, not a vault door. (The self-hosted
// build runs one process, where it is exact.)
const hits = new Map<string, number[]>()

/** True when `key` has already used `limit` tries in the last `windowMs`; otherwise records this try and returns false. */
export function tooMany(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
  if (recent.length >= limit) {
    hits.set(key, recent)
    return true
  }
  recent.push(now)
  hits.set(key, recent)
  // Don't let the map grow without end.
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k)
  return false
}

/** Who is calling: the first address in x-forwarded-for (set by the platform's proxy), else one shared bucket. */
export function callerOf(req: Request): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown'
}
