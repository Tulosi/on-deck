// Watch times from Plex / Jellyfin → the library entry's last_activity_at, so Home's Continue reflects when you
// actually watched (not when the sync ran).
import { store } from './store.ts'

/** Moves the user's library entry's last_activity_at forward to `iso` (never backwards). Best effort. */
export async function saveActivity(userId: string, tmdbId: number, mediaType: 'movie' | 'tv', iso: string) {
  try {
    const titleId = await store().titles.idBySource(mediaType, 'tmdb', String(tmdbId))
    if (!titleId) return
    await store().items.raiseLastActivity(userId, titleId, iso)
  } catch {
    // not worth failing the sync over
  }
}

export type SyncService = 'plex' | 'jellyfin' | 'steam' | 'gog'

/**
 * Notes that a sync with `service` just reached it (profiles.<service>_synced_at, shown in Settings → Connections).
 * Written at most once a minute per user, since a sync run checks many titles. Best effort.
 */
export async function stampSynced(userId: string, service: SyncService) {
  try {
    const now = new Date()
    const minuteAgo = new Date(now.getTime() - 60_000).toISOString()
    await store().profiles.stampSynced(userId, `${service}_synced_at`, now.toISOString(), minuteAgo)
  } catch {
    // not worth failing the sync over
  }
}
