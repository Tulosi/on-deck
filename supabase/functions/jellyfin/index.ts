// Links a user's Jellyfin or Emby server and reads their watch history for one movie / show, like plex-watch.
// One of the two per user: they share the jellyfin_* columns, with jellyfin_product saying which it is.
//   Jellyfin (Quick Connect: the user approves a code in Jellyfin, no password here):
//   POST { action: 'start', url }           → { code, secret, server } — show the code; the user enters it in Jellyfin
//   POST { action: 'check', url, secret }   → { linked, username?, server? } — poll until linked
//   Emby (no Quick Connect): the password goes to the user's server once, for a token; it isn't stored or logged.
//   POST { action: 'password', url, username, password } → { linked, username, server }
//   POST { action: 'status' }               → { linked, username, server, url, product }
//   POST { action: 'unlink' }               → { linked: false }
//   POST { action: 'sync', tmdbId, title, mediaType: 'tv' | 'movie' }
//     → { configured, found, server, itemUrl, lastWatched / watchedCount / episodes (TV), movie (movies) }
// The server URL must be public https (Supabase can't reach a home network). The Jellyfin token is stored
// server-side only (user_integrations, no client grants). Caller must be signed in (or the daily job).
// Side effect of sync: Jellyfin's later "last played" time moves the item's last_activity_at forward.
import { saveActivity, stampSynced } from '../_shared/activity.ts'
import { admin, HttpError, json, requireUser, serve } from '../_shared/http.ts'
import {
  findByTmdb,
  itemUrl,
  JellyfinError,
  passwordSignIn,
  productName,
  publicInfo,
  quickConnectApproved,
  quickConnectSignIn,
  quickConnectStart,
  signOut,
  watchState,
  type JfServer,
  type Product,
} from '../_shared/jellyfinApi.ts'
import { checkPublicUrl } from '../_shared/plex.ts'

// deno-lint-ignore no-explicit-any
type Json = any

const COLUMNS =
  'jellyfin_url, jellyfin_token, jellyfin_user_id, jellyfin_username, jellyfin_server_id, jellyfin_server_name, jellyfin_product'
const CLEARED = {
  jellyfin_url: null,
  jellyfin_token: null,
  jellyfin_user_id: null,
  jellyfin_username: null,
  jellyfin_server_id: null,
  jellyfin_server_name: null,
  jellyfin_product: 'jellyfin',
}

async function load(userId: string) {
  const { data } = await admin().from('user_integrations').select(COLUMNS).eq('user_id', userId).maybeSingle()
  return data?.jellyfin_token && data.jellyfin_url && data.jellyfin_user_id ? data : null
}

serve(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed')
  const user = await requireUser(req)
  const deviceId = `on-deck-${user.id}`
  const body = (await req.json().catch(() => null)) as Json

  try {
    switch (body?.action) {
      case 'start': {
        const url = checkPublicUrl(String(body.url ?? ''), 'jellyfin')
        const s: JfServer = { url, deviceId }
        const info = await publicInfo(s)
        if (info.product === 'emby') throw new HttpError(400, 'jellyfin_is_emby')
        const { code, secret } = await quickConnectStart(s)
        return json({ code, secret, server: info.serverName })
      }

      case 'check': {
        const url = checkPublicUrl(String(body.url ?? ''), 'jellyfin')
        const secret = typeof body.secret === 'string' ? body.secret.slice(0, 200) : ''
        if (!secret) throw new HttpError(400, 'missing_secret')
        const s: JfServer = { url, deviceId }
        if (!(await quickConnectApproved(s, secret))) return json({ linked: false })
        const auth = await quickConnectSignIn(s, secret)
        const info = await publicInfo(s)
        const { error } = await admin()
          .from('user_integrations')
          .upsert({
            user_id: user.id,
            jellyfin_url: url,
            jellyfin_token: auth.token,
            jellyfin_user_id: auth.userId,
            jellyfin_username: auth.username,
            jellyfin_server_id: auth.serverId || info.serverId,
            jellyfin_server_name: info.serverName,
            jellyfin_product: 'jellyfin',
          })
        if (error) throw new HttpError(500, 'save_failed')
        return json({ linked: true, username: auth.username, server: info.serverName })
      }

      case 'password': {
        const url = checkPublicUrl(String(body.url ?? ''), 'jellyfin')
        const username = typeof body.username === 'string' ? body.username.trim().slice(0, 200) : ''
        const password = typeof body.password === 'string' ? body.password.slice(0, 500) : ''
        if (!username) throw new HttpError(400, 'missing_username')
        const s: JfServer = { url, deviceId, product: 'emby' }
        const info = await publicInfo(s)
        if (info.product !== 'emby') throw new HttpError(400, 'emby_is_jellyfin')
        const auth = await passwordSignIn(s, username, password)
        const { error } = await admin()
          .from('user_integrations')
          .upsert({
            user_id: user.id,
            jellyfin_url: url,
            jellyfin_token: auth.token,
            jellyfin_user_id: auth.userId,
            jellyfin_username: auth.username,
            jellyfin_server_id: auth.serverId || info.serverId,
            jellyfin_server_name: info.serverName,
            jellyfin_product: 'emby',
          })
        if (error) throw new HttpError(500, 'save_failed')
        return json({ linked: true, username: auth.username, server: info.serverName })
      }

      case 'status': {
        const j = await load(user.id)
        return json({
          linked: !!j,
          username: j?.jellyfin_username ?? null,
          server: j?.jellyfin_server_name ?? null,
          url: j?.jellyfin_url ?? null,
          product: (j?.jellyfin_product as Product | null) ?? null,
        })
      }

      case 'unlink': {
        const j = await load(user.id)
        if (j) await signOut({ url: j.jellyfin_url, deviceId, token: j.jellyfin_token, product: j.jellyfin_product })
        const { error } = await admin().from('user_integrations').update(CLEARED).eq('user_id', user.id)
        if (error) throw new HttpError(500, 'save_failed')
        return json({ linked: false })
      }

      case 'sync': {
        const tmdbId = Number(body.tmdbId)
        if (!Number.isInteger(tmdbId) || tmdbId <= 0) throw new HttpError(400, 'bad_tmdb_id')
        const title = typeof body.title === 'string' ? body.title.trim().slice(0, 200) : ''
        if (!title) throw new HttpError(400, 'missing_title')
        const kind = body.mediaType === 'movie' ? 'movie' : 'tv'

        const j = await load(user.id)
        if (!j) return json({ configured: false })
        const s: JfServer = { url: j.jellyfin_url, deviceId, token: j.jellyfin_token, product: j.jellyfin_product }
        const server = j.jellyfin_server_name ?? productName(j.jellyfin_product)
        const item = await findByTmdb(s, j.jellyfin_user_id, kind, title, tmdbId)
        await stampSynced(user.id, 'jellyfin') // reached the server
        if (!item) return json({ configured: true, found: false, reason: 'not_on_server' })
        const w = await watchState(s, j.jellyfin_user_id, kind, item)
        if (w.lastPlayed) await saveActivity(user.id, tmdbId, kind, new Date(w.lastPlayed).toISOString())
        return json({
          configured: true,
          found: true,
          server,
          itemUrl: itemUrl(s, String(item.Id), j.jellyfin_server_id ?? ''),
          ...(kind === 'movie'
            ? { movie: w.movie }
            : { lastWatched: w.lastWatched, watchedCount: w.watchedCount, plexEpisodes: w.episodes, have: w.have, seen: w.seen }),
        })
      }
    }
  } catch (err) {
    if (err instanceof JellyfinError) throw new HttpError(err.status, err.code)
    throw err
  }
  throw new HttpError(400, 'unknown_action')
})
