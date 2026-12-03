// When each background check last ran on this device, so a check that ran recently isn't repeated on every visit
// (the daily server job keeps things fresh in between). "Check now" (useCheckNow) forgets these and runs them all.

export type CheckName = 'availability' | 'prices' | 'steam' | 'gog' | 'plex'
export const CHECKS: CheckName[] = ['availability', 'prices', 'steam', 'gog', 'plex']

/** How long a check counts as recent. */
export const CHECK_EVERY_MS = 60 * 60_000

const key = (userId: string, name: CheckName | 'manual') => `on-deck:checked:${userId}:${name}`

/** When it last ran here (ms), or 0 if never or storage is unavailable. */
export function lastRun(userId: string, name: CheckName | 'manual'): number {
  try {
    return Number(localStorage.getItem(key(userId, name))) || 0
  } catch {
    return 0
  }
}

export function markRun(userId: string, name: CheckName | 'manual', at = Date.now()) {
  try {
    localStorage.setItem(key(userId, name), String(at))
  } catch {
    // not kept: the check simply runs again next visit
  }
}

export const isDue = (userId: string, name: CheckName) => Date.now() - lastRun(userId, name) >= CHECK_EVERY_MS

export function forgetRuns(userId: string) {
  for (const name of CHECKS) {
    try {
      localStorage.removeItem(key(userId, name))
    } catch {
      // nothing to forget
    }
  }
}
