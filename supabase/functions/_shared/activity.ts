// Watch times from Plex / Jellyfin → the library entry's last_activity_at, so Home's Continue reflects when you
// actually watched (not when the sync ran).
import { admin } from './http.ts'

/** Moves the user's library entry's last_activity_at forward to `iso` (never backwards). Best effort. */
export async function saveActivity(userId: string, tmdbId: number, mediaType: 'movie' | 'tv', iso: string) {
  try {
    const db = admin()
    const { data: t } = await db
      .from('titles')
      .select('id')
      .eq('source', 'tmdb')
      .eq('media_type', mediaType)
      .eq('source_id', String(tmdbId))
      .maybeSingle()
    if (!t) return
    await db
      .from('user_items')
      .update({ last_activity_at: iso })
      .eq('user_id', userId)
      .eq('title_id', t.id)
      .or(`last_activity_at.is.null,last_activity_at.lt."${iso}"`)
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
    const col = `${service}_synced_at`
    const now = new Date()
    const minuteAgo = new Date(now.getTime() - 60_000).toISOString()
    await admin()
      .from('profiles')
      .update({ [col]: now.toISOString() })
      .eq('user_id', userId)
      .or(`${col}.is.null,${col}.lt."${minuteAgo}"`)
  } catch {
    // not worth failing the sync over
  }
}
