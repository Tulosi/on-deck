// Stored availability for the user's movies/TV: on their Plex (via their Seerr), on their Jellyfin, and on the
// streaming services they opted in to (TMDB watch providers, their region). Results go into `user_availability`.
//   POST { action: 'refresh', titleIds?: string[], before?: ISO timestamp }
//     → { checked, remaining, rows: [...] }
// Without titleIds it picks the user's due titles, oldest-checked first, up to BATCH per call; the app calls
// again while `remaining` > 0. Due = not checked in the last 12 h, or — when `before` is given (e.g. after
// the user changed region / services / Seerr) — checked before that moment. Caller must be signed in.
import { admin, HttpError, json, requireUser, serve } from '../_shared/http.ts'
import { readIntegration } from '../_shared/integrations.ts'
import { itemUrl, libraryIndex, type JfServer } from '../_shared/jellyfinApi.ts'
import { checkSeerrUrl, loadIntegration } from '../_shared/plex.ts'
import { watchProviders } from '../_shared/providers.ts'
import { details, keyAuth, login, mapStatus } from '../_shared/seerr.ts'

const BATCH = 20
const STALE_MS = 12 * 60 * 60 * 1000

// deno-lint-ignore no-explicit-any
type Json = Record<string, any>

interface TitleRef {
  id: string
  media_type: 'movie' | 'tv'
  source: string
  source_id: string
}

const onServer = (s: string | null | undefined) => s === 'available' || s === 'partial'
const wasRequested = (s: string | null | undefined) => s === 'pending' || s === 'processing' || s === 'requested'

/**
 * The moment a title lands on one of your own servers (Plex, or Jellyfin / Emby), even when it was already on a
 * streaming service (so "available" didn't change). When it was requested before, the alert says the request is
 * ready. Not on the first check (no previous row), so linking a server doesn't announce the whole library.
 */
function serverArrival(prev: Json | undefined, plex: string | null, jellyfin: string | null, nowIso: string) {
  if (!prev) return {}
  for (const [on, now, before] of [
    ['plex', plex, prev.plex_status],
    ['jellyfin', jellyfin, prev.jellyfin_status],
  ] as const) {
    if (onServer(now) && !onServer(before) && before != null)
      return { server_ready_at: nowIso, server_ready_on: on, server_ready_requested: wasRequested(before) }
  }
  return {}
}

serve(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed')
  const user = await requireUser(req)
  const body = (await req.json().catch(() => null)) as Json | null
  if (body?.action !== 'refresh') throw new HttpError(400, 'unknown_action')
  const db = admin()

  // The user's movies/TV (via their own items — never other users' titles).
  const { data: items, error } = await db
    .from('user_items')
    .select('title:titles(id, media_type, source, source_id)')
    .eq('user_id', user.id)
  if (error) throw new HttpError(500, 'load_failed')
  const titles = ((items ?? []) as unknown as { title: TitleRef }[])
    .map((i) => i.title)
    .filter((t) => t && t.source === 'tmdb' && (t.media_type === 'movie' || t.media_type === 'tv'))

  const { data: existingRows } = await db
    .from('user_availability')
    .select('title_id, available, checked_at, plex_status, jellyfin_status')
    .eq('user_id', user.id)
  const existing = new Map((existingRows ?? []).map((r) => [r.title_id as string, r]))

  // Which titles to check this call.
  const wanted = Array.isArray(body.titleIds) ? new Set(body.titleIds.map(String)) : null
  const now = Date.now()
  const before = typeof body.before === 'string' && Number.isFinite(Date.parse(body.before)) ? Date.parse(body.before) : null
  const due = titles
    .filter((t) => (wanted ? wanted.has(t.id) : true))
    .filter((t) => {
      if (wanted) return true
      const at = existing.get(t.id)?.checked_at
      if (!at) return true
      if (before != null) return Date.parse(at) < before
      return now - Date.parse(at) > STALE_MS
    })
    .sort((a, b) => Date.parse(existing.get(a.id)?.checked_at ?? '0') - Date.parse(existing.get(b.id)?.checked_at ?? '0'))
  const batch = due.slice(0, BATCH)
  if (batch.length === 0) return json({ checked: 0, remaining: 0, rows: [] })

  // User context: region, chosen services, Plex/Seerr.
  const { data: profile } = await db.from('profiles').select('country_code, streaming_services').eq('user_id', user.id).maybeSingle()
  const country = (profile?.country_code as string | undefined) ?? 'US'
  const mine = new Set((profile?.streaming_services as string[] | undefined) ?? [])
  const integ = await loadIntegration(user.id)

  let seerr: { base: string; cookie: string } | null = null
  const plexSetUp = !!(integ.plexToken && integ.seerrUrl)
  if (plexSetUp) {
    try {
      const base = await checkSeerrUrl(integ.seerrUrl!)
      seerr = { base, cookie: await login(base, integ.plexToken!) }
    } catch (err) {
      console.error('seerr login failed — Plex status skipped this run', err)
    }
  }

  // Jellyfin: one read of the whole library (TMDB ids) covers the batch. Null = not linked or unreachable.
  let jellyfin: Map<string, string> | null = null
  const jf = await readIntegration(
    user.id,
    'jellyfin_url, jellyfin_token, jellyfin_user_id, jellyfin_server_id, jellyfin_product, jellyfin_seerr_url, jellyfin_seerr_key, jellyfin_seerr_user',
  )
  const jellyfinLinked = !!(jf?.jellyfin_url && jf.jellyfin_token && jf.jellyfin_user_id)
  const jfServer: JfServer | null = jellyfinLinked
    ? { url: jf!.jellyfin_url, token: jf!.jellyfin_token, deviceId: `on-deck-${user.id}`, product: jf!.jellyfin_product }
    : null
  if (jfServer) {
    try {
      jellyfin = await libraryIndex(jfServer, jf!.jellyfin_user_id)
    } catch (err) {
      console.error('jellyfin library read failed — keeping stored Jellyfin status this run', err)
    }
  }

  // The Seerr paired with Jellyfin: only to tell "requested" from "missing" for titles not on Jellyfin yet.
  let jfSeerr: { base: string; auth: Record<string, string> } | null = null
  if (jellyfin && jf?.jellyfin_seerr_url && jf.jellyfin_seerr_key) {
    try {
      jfSeerr = { base: await checkSeerrUrl(jf.jellyfin_seerr_url), auth: keyAuth(jf.jellyfin_seerr_key, jf.jellyfin_seerr_user) }
    } catch {
      jfSeerr = null
    }
  }

  const rows: Json[] = []
  for (const t of batch) {
    const tmdbId = Number(t.source_id)
    const prev = existing.get(t.id)

    // Plex via Seerr (null when not set up, or when this lookup fails — keep the previous value then).
    let plexStatus: string | null = null
    let plexLink: string | null = null
    let plexChecked = false
    if (seerr) {
      try {
        const d = await details(seerr.base, seerr.cookie, t.media_type, tmdbId)
        plexStatus = mapStatus(d?.mediaInfo?.status)
        plexLink = onServer(plexStatus) ? (d?.mediaInfo?.plexUrl ?? d?.mediaInfo?.mediaUrl ?? null) : null
        plexChecked = true
      } catch (err) {
        console.error('seerr lookup failed', t.id, err)
      }
    }

    // The user's streaming services that have it.
    let streaming: string[] = []
    let streamingChecked = false
    if (mine.size > 0) {
      try {
        const p = await watchProviders(tmdbId, t.media_type, country)
        streaming = [...p.stream, ...p.free].map((x) => x.name).filter((n) => mine.has(n))
        streamingChecked = true
      } catch (err) {
        console.error('provider lookup failed', t.id, err)
      }
    } else {
      streamingChecked = true // nothing to match against
    }

    // If a lookup failed, don't overwrite the stored value with "unknown".
    // Plex counts as set up when there's a Plex link and a Seerr address, even if signing in to Seerr failed this
    // run: then every title would read "not on Plex", so they're all left as they were until it can sign in again.
    if ((plexSetUp && !plexChecked) || !streamingChecked || (jellyfinLinked && !jellyfin)) continue

    const jfItemId = jellyfin?.get(`${t.media_type}:${tmdbId}`)
    let jellyfinStatus: string | null = jellyfin ? (jfItemId ? 'available' : 'missing') : null
    const jellyfinLink = jfServer && jfItemId ? itemUrl(jfServer, jfItemId, jf!.jellyfin_server_id ?? '') : null
    if (jellyfinStatus === 'missing' && jfSeerr) {
      try {
        const st = mapStatus((await details(jfSeerr.base, jfSeerr.auth, t.media_type, tmdbId))?.mediaInfo?.status)
        if (st === 'pending' || st === 'processing') jellyfinStatus = 'requested'
      } catch (err) {
        console.error('jellyfin seerr lookup failed', t.id, err)
      }
    }
    const available = plexStatus === 'available' || plexStatus === 'partial' || jellyfinStatus === 'available' || streaming.length > 0
    const flipped = !prev || prev.available !== available
    const nowIso = new Date().toISOString()
    rows.push({
      user_id: user.id,
      title_id: t.id,
      plex_status: plexStatus,
      jellyfin_status: jellyfinStatus,
      plex_link: plexLink,
      jellyfin_link: jellyfinLink,
      streaming,
      country,
      available,
      checked_at: nowIso,
      ...(flipped ? { available_changed_at: nowIso } : {}),
      ...(available && prev && !prev.available ? { became_available_at: nowIso } : {}),
      ...serverArrival(prev, plexStatus, jellyfinStatus, nowIso),
    })
  }

  if (rows.length > 0) {
    // One upsert per set of columns: in a mixed batch, PostgREST sets a column a row leaves out to null, which
    // would wipe an earlier became_available_at / server_ready_at.
    const groups = new Map<string, Json[]>()
    for (const r of rows) {
      const key = Object.keys(r).sort().join(',')
      groups.set(key, [...(groups.get(key) ?? []), r])
    }
    let upsertError: unknown = null
    for (const g of groups.values()) {
      const { error } = await db.from('user_availability').upsert(g, { onConflict: 'user_id,title_id' })
      if (error) upsertError = error
    }
    if (upsertError) {
      console.error(upsertError)
      throw new HttpError(500, 'save_failed')
    }
  }
  return json({ checked: rows.length, remaining: Math.max(0, due.length - batch.length), rows })
})
