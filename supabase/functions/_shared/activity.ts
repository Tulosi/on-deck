// Watch times from Plex / Jellyfin → the library entry's last_activity_at, so Home's Continue reflects when you
// actually watched (not when the sync ran).
import { admin } from './http.ts'

/** Moves the user's library entry's last_activity_at forward to `iso` (never backwards). Best effort. */
export async function saveActivity(userId: string, tmdbId: number, mediaType: 'movie' | 'tv', iso: string) {
  try {
    const db = admin()
    const { data: t } = await db.from('titles').select('id').eq('source', 'tmdb').eq('media_type', mediaType).eq('source_id', String(tmdbId)).maybeSingle()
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
