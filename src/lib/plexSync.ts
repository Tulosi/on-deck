// Background Plex / Jellyfin sync: brings watch progress into your library without opening each title's page.
// Same rules as the show page (supabase/functions/_shared/plexApply.ts); the `daily` job does this too,
// server-side, every few hours.
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { finalSeasonOf, pickSource, plexPatch, type PlexItemState } from '../../supabase/functions/_shared/plexApply.ts'
import { useAuth } from './auth'
import { callFn, plexWatchKey, tmdbRef, useJellyfinStatus, usePlexStatus, type PlexWatch } from './integrations'
import { useItems, useUpdateItem } from './library'
import { CHECK_EVERY_MS, isDue, markRun } from './checkTimes'
import type { UserItem } from '../types'

/** An item's current state, in the shape the shared Plex rules take. */
export function plexStateOf(item: UserItem): PlexItemState {
  return {
    mediaType: item.title.mediaType === 'movie' ? 'movie' : 'tv',
    progress: item.progress,
    tvProgress: item.tvProgress ?? null,
    plexSync: item.plexSync !== false,
    showStatus: typeof item.title.details?.status === 'string' ? item.title.details.status : null,
    finalSeason: finalSeasonOf(item.title.details),
    seasonOverrides: item.seasonOverrides ?? null,
    episodeOverrides: item.episodeOverrides ?? null,
  }
}

/** Titles whose Plex progress can still move them along. */
function syncable(i: UserItem): boolean {
  if (i.plexSync === false) return false
  if (i.title.mediaType === 'tv') return ['wanted', 'in_progress', 'caught_up'].includes(i.progress)
  if (i.title.mediaType === 'movie') return i.progress === 'wanted' || i.progress === 'in_progress'
  return false
}

const PER_PASS = 6
/** After a read fails (a server that's down), the next check is due this much later, not an hour later. */
const RETRY_MS = 5 * 60_000
const NEW_MS = 15 * 60_000
/** Items already checked this session (the daily job covers the rest over time). */
const checked = new Set<string>()

/** Set by "Check now": keep going, a few titles a pass, until every title has been checked again. */
let forcing = false
const forceListeners = new Set<() => void>()

/** "Check now": check every title again. */
export function recheckPlexSync() {
  checked.clear()
  forcing = true
  forceListeners.forEach((f) => f())
}

/**
 * On app load (and whenever the library changes, e.g. right after adding a title), checks Plex for a few
 * titles at a time: just-added titles first, then shows you're watching, then the rest. Mount once (AppShell).
 * At most once an hour per device (just-added titles always), unless "Check now" asks again.
 */
export function usePlexBackgroundSync() {
  const { user } = useAuth()
  const { items, isSample, isLoading } = useItems()
  const plex = usePlexStatus()
  const jellyfin = useJellyfinStatus()
  const linked = { plex: !!plex.data?.linked, jellyfin: !!jellyfin.data?.linked }
  const update = useUpdateItem()
  const queryClient = useQueryClient()
  const running = useRef(false)
  // Bumped to start another pass: by "Check now", and after each pass while it's working through everything.
  const [pass, setPass] = useState(0)
  useEffect(() => {
    const next = () => setPass((n) => n + 1)
    forceListeners.add(next)
    return () => void forceListeners.delete(next)
  }, [])

  useEffect(() => {
    // Wait for both link states, so a show tracked from Jellyfin isn't read from Plex in the meantime.
    if (plex.isLoading || jellyfin.isLoading) return
    if (!user || isSample || isLoading || (!linked.plex && !linked.jellyfin) || running.current) return
    const now = Date.now()
    const rank = (i: UserItem) =>
      i.addedAt && now - Date.parse(i.addedAt) < NEW_MS ? 0 : i.progress === 'in_progress' || i.progress === 'caught_up' ? 1 : 2
    // Checked in the last hour (on this device): only just-added titles, until it's due again or "Check now".
    const due = forcing || isDue(user.id, 'plex')
    const batch = items
      .filter((i) => syncable(i) && !checked.has(i.id) && tmdbRef(i.title) && (due || rank(i) === 0))
      .sort((a, b) => rank(a) - rank(b) || Date.parse(b.updatedAt ?? '0') - Date.parse(a.updatedAt ?? '0'))
      .slice(0, PER_PASS)
    if (batch.length === 0) {
      forcing = false
      return
    }
    batch.forEach((i) => checked.add(i.id))
    if (due) markRun(user.id, 'plex')
    running.current = true

    void (async () => {
      let down = false
      try {
        for (const item of batch) {
          const ref = tmdbRef(item.title)!
          // Same cache entries the title page uses, so opening it right after doesn't ask the servers again.
          const body = { action: 'sync', tmdbId: ref.tmdbId, title: item.title.title, mediaType: ref.mediaType }
          const read = (queryKey: unknown[], queryFn: () => Promise<PlexWatch>) =>
            queryClient.fetchQuery({ queryKey, staleTime: 10 * 60_000, queryFn }).catch(() => null)
          const [p, j] = await Promise.all([
            linked.plex
              ? read(plexWatchKey(user.id, ref, item.plexServer), () =>
                  callFn<PlexWatch>('plex-watch', { ...body, server: item.plexServer }),
                )
              : null,
            linked.jellyfin
              ? read(['jellyfin-watch', user.id, ref.mediaType, ref.tmdbId], () => callFn<PlexWatch>('jellyfin', body))
              : null,
          ])
          const source = pickSource(item.watchSource, p, j)
          // A server that didn't answer (null), with no other server having the title: leave the title as it is, and
          // look again soon. (An answer of "not on this server" isn't a failure.)
          if (!source && ((linked.plex && !p) || (linked.jellyfin && !j))) {
            down = true
            if (!forcing) checked.delete(item.id)
            continue
          }
          const w = source === 'jellyfin' ? j : source === 'plex' ? p : null
          const patch = plexPatch(plexStateOf(item), w)
          if (patch) await update(item, { ...patch, fromPlex: true }).catch(() => undefined)
        }
      } finally {
        // Due again in RETRY_MS if anything couldn't be read (when due is true markRun above stamped it as just run).
        if (down) {
          markRun(user.id, 'plex', Date.now() - CHECK_EVERY_MS + RETRY_MS)
          forcing = false // "Check now" doesn't keep hammering a server that isn't answering
        }
        running.current = false
        if (forcing) setPass((n) => n + 1)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, user, isSample, isLoading, linked.plex, linked.jellyfin, plex.isLoading, jellyfin.isLoading, pass])
}
