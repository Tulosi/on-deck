// The checks that run when the app opens: availability (Plex, Jellyfin, streaming), game prices, and what you own
// or played on Steam and GOG. Each runs at most once an hour per device; the daily server job keeps things fresh
// in between. "Check now" runs them all again, every title included. (The Plex / Jellyfin watch sync has its own
// pass in plexSync.ts, with the same hourly rule.)
import { useEffect, useSyncExternalStore } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useAuth } from './auth'
import { checkGogOwned } from './gog'
import { libraryKey, reloadLibrarySoon } from './library'
import { refreshAvailabilityBatch, refreshPricesBatch } from './titleSources'
import { recheckPlexSync } from './plexSync'
import { checkSteamOwned } from './steam'
import { data as backend } from './data'
import { forgetRuns, isDue, markRun, type CheckName } from './checkTimes'

/**
 * Runs the checks that are due (all of them when `force`). Availability and prices go through every title when
 * forced, not only the ones older than 12 hours. Resolves with whether anything may have changed.
 */
async function runChecks(queryClient: QueryClient, userId: string, force: boolean): Promise<boolean> {
  const before = force ? new Date().toISOString() : undefined
  let changed = false
  const due = (name: CheckName) => {
    if (!force && !isDue(userId, name)) return false
    markRun(userId, name)
    return true
  }
  const batches = async (run: typeof refreshPricesBatch, max: number) => {
    for (let i = 0; i < max; i++) {
      const { checked, remaining } = await run(before ? { before } : {})
      if (checked > 0) changed = true
      if (remaining === 0) break
    }
  }
  const owned = async (check: typeof checkSteamOwned) => {
    const r = await check()
    if (!r.linked) return
    // Play time changes without a count, so the list is reloaded whenever the account is linked.
    changed = true
    // The profile carries the new sync time shown in Settings.
    void queryClient.invalidateQueries({ queryKey: ['profile', userId] })
  }
  const tasks: Promise<unknown>[] = []
  if (due('availability')) tasks.push(batches(refreshAvailabilityBatch, 10))
  if (due('prices')) tasks.push(batches(refreshPricesBatch, 5))
  if (due('steam')) tasks.push(owned(checkSteamOwned))
  if (due('gog')) tasks.push(owned(checkGogOwned))
  const results = await Promise.allSettled(tasks)
  for (const r of results) if (r.status === 'rejected') console.warn('background check failed', r.reason)
  return changed
}

/** Once per app load: the checks that are due. Mount once (AppShell). */
const started = new Set<string>()
export function useBackgroundChecks() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  useEffect(() => {
    if (!user || !backend || started.has(user.id)) return
    started.add(user.id)
    void runChecks(queryClient, user.id, false).then((changed) => {
      // Nothing was due or nothing changed (the usual case): the list already has it all.
      if (changed) reloadLibrarySoon(queryClient, user.id)
    })
  }, [user, queryClient])
}

// ── "Check now" ──

let running = false
const listeners = new Set<() => void>()
const setRunning = (v: boolean) => {
  running = v
  listeners.forEach((f) => f())
}
const subscribe = (f: () => void) => {
  listeners.add(f)
  return () => void listeners.delete(f)
}

/**
 * Runs every check again now: availability and prices for every title, Steam and GOG, and the Plex / Jellyfin
 * watch sync for every title. Then reloads the library and what Home shows from your servers.
 */
export function useCheckNow() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const busy = useSyncExternalStore(subscribe, () => running)
  const run = async () => {
    if (!user || !backend || running) return
    setRunning(true)
    try {
      forgetRuns(user.id)
      recheckPlexSync()
      await runChecks(queryClient, user.id, true)
      markRun(user.id, 'manual')
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: libraryKey(user.id) }),
        queryClient.invalidateQueries({ queryKey: ['profile', user.id] }),
        ...['plex-watch', 'jellyfin-watch', 'seerr', 'steam-new', 'gog-new', 'plex-recent', 'jellyfin-recent'].map((k) =>
          queryClient.invalidateQueries({ queryKey: [k] }),
        ),
      ])
    } finally {
      setRunning(false)
    }
  }
  return { run, busy }
}
