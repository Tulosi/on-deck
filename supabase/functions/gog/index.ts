// GOG link (by public profile username) and the "already owned" check. Caller must be signed in.
//   POST { action: 'link', username }   → checks the GOG profile can be read, stores the username
//                                          → { linked: true, username, games }
//   POST { action: 'unlink' }           → { linked: false }
//   POST { action: 'owned', titleIds? } → for the user's games on their GOG profile: marks them In Your Library,
//                                          records play time, and moves Wanted → In Progress once there's play
//                                          time. Never overrides what the user set by hand (same rules as Steam).
//                                          → { checked, newlyOwned, newlyStarted, linked, private? }
// GOG has no official API for other apps, and no sign-in is used: the profile's game list must be public
// (GOG → Settings → Privacy → "Who can see my profile": Everyone). See _shared/gog.ts.
import { HttpError, json, requireUser, serve } from '../_shared/http.ts'
import { store } from '../_shared/store.ts'
import { stampSynced } from '../_shared/activity.ts'
import { GOG_USERNAME, gogLibrary } from '../_shared/gog.ts'
import { GOG_SOURCE, igdb } from '../_shared/igdb.ts'

// deno-lint-ignore no-explicit-any
type Json = Record<string, any>

/**
 * GOG product ids for IGDB games whose title row doesn't have one yet (titles added before GOG was supported).
 * The answer (null when the game isn't on GOG) is saved on the title so it's only looked up once.
 */
async function fillGogIds(rows: Json[]): Promise<void> {
  const missing = rows.filter((r) => r.title?.source === 'igdb' && !('gog_id' in (r.title.external_ids ?? {})))
  if (!missing.length) return
  for (let i = 0; i < missing.length; i += 200) {
    const chunk = missing.slice(i, i + 200)
    const links = await igdb(
      'external_games',
      `fields game,uid; where external_game_source = ${GOG_SOURCE} & game = (${chunk.map((r) => Number(r.title.source_id)).join(',')}); limit 500;`,
    ).catch(() => null)
    if (!links) return // IGDB is down: try again next time
    const byGame = new Map(links.map((l) => [String(l.game), String(l.uid)]))
    for (const r of chunk) {
      const gogId = byGame.get(String(r.title.source_id)) ?? null
      const ids = { ...(r.title.external_ids ?? {}), gog_id: gogId }
      r.title.external_ids = ids
      await store().titles.setExternalIds(r.title.id, ids)
    }
  }
}

serve(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed')
  const user = await requireUser(req)
  const body = (await req.json().catch(() => null)) as Json | null

  switch (body?.action) {
    case 'link': {
      const username = String(body.username ?? '')
        .trim()
        .replace(/^https?:\/\/(www\.)?gog\.com\/u\//i, '')
        .replace(/[/?#].*$/, '')
      if (!GOG_USERNAME.test(username)) throw new HttpError(400, 'gog_bad_username')
      const lib = await gogLibrary(username)
      if (!lib.ok) throw new HttpError(lib.reason === 'unavailable' ? 502 : 400, `gog_${lib.reason}`)
      // Linking turns on "Ask about new GOG games" by default. A null seen-list means the first check takes a
      // baseline, so games already owned now go through the import picker, not Home prompts.
      await store()
        .profiles.update(user.id, { gog_username: username, gog_sync: true, gog_seen_ids: null })
        .catch(() => {
          throw new HttpError(500, 'save_failed')
        })
      return json({ linked: true, username, games: lib.games.size })
    }

    case 'unlink': {
      await store()
        .profiles.update(user.id, { gog_username: null })
        .catch(() => {})
      return json({ linked: false })
    }

    case 'owned': {
      const profile = await store().profiles.read(user.id, 'gog_username')
      const username = profile?.gog_username as string | null
      if (!username) return json({ checked: 0, newlyOwned: 0, newlyStarted: 0, linked: false })

      const titleIds = Array.isArray(body.titleIds) && body.titleIds.length ? body.titleIds.map(String) : undefined
      const rows = await store()
        .items.syncRows(user.id, 'gog', titleIds)
        .catch(() => {
          throw new HttpError(500, 'load_failed')
        })
      const games = (rows as Json[]).filter((r) => r.title?.media_type === 'game')
      if (games.length === 0) {
        await stampSynced(user.id, 'gog')
        return json({ checked: 0, newlyOwned: 0, newlyStarted: 0, linked: true })
      }

      const lib = await gogLibrary(username)
      if (!lib.ok) return json({ checked: games.length, newlyOwned: 0, newlyStarted: 0, linked: true, private: lib.reason === 'private' })
      await stampSynced(user.id, 'gog')
      await fillGogIds(games)

      let newlyOwned = 0
      let newlyStarted = 0
      const nowIso = new Date().toISOString()
      for (const g of games) {
        const gogId = g.title.external_ids?.gog_id
        const hit = gogId ? lib.games.get(String(gogId)) : undefined
        const patch: Json = {}
        if (!hit) {
          // Gone from the profile (refunded, or hidden): stop counting it as on GOG.
          if (g.gog_playtime_minutes != null) Object.assign(patch, { gog_playtime_minutes: null, gog_last_played: null })
        } else {
          // Play time is always recorded (it's just information). Non-null also means "on GOG".
          const sameLast = (Date.parse(g.gog_last_played ?? '') || 0) === (Date.parse(hit.lastPlayed ?? '') || 0)
          if (g.gog_playtime_minutes !== hit.minutes || !sameLast) {
            patch.gog_playtime_minutes = hit.minutes
            patch.gog_last_played = hit.lastPlayed
          }
          // In Your Library — unless the user set it themselves.
          if (!g.owned && !g.owned_locked) {
            patch.owned = true
            newlyOwned++
          }
          // Wanted → In Progress once there's play time — forward only, unless the user set the status.
          if (hit.minutes > 0 && g.progress === 'wanted' && !g.progress_locked) {
            patch.progress = 'in_progress'
            if (!g.started_at) patch.started_at = hit.lastPlayed ?? nowIso
            newlyStarted++
          }
        }
        if (Object.keys(patch).length) {
          await store()
            .items.patch(user.id, g.id, patch)
            .catch(() => {
              throw new HttpError(500, 'save_failed')
            })
        }
      }
      return json({ checked: games.length, newlyOwned, newlyStarted, linked: true })
    }
  }
  throw new HttpError(400, 'unknown_action')
})
