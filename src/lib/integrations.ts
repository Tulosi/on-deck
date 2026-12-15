// Profile settings (region, Seerr URL), Plex linking, and "where to watch" lookups.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { MediaType, Title } from '../types'
import { useAuth } from './auth'
import { functionError, refreshAvailability, refreshPrices } from './titleSources'
import { pickSource, type WatchSource } from '../../supabase/functions/_shared/plexApply.ts'
import { jfName, setJfProduct, type JfProduct } from './jfName'
import { supabase } from './supabase'

export async function callFn<T>(name: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const { data, error } = await supabase!.functions.invoke(name, { body, signal })
  if (error) throw await functionError(error)
  return data as T
}

/** Turns function error codes into something a person can act on. */
/** `server`: the name for jellyfin_* errors ("Jellyfin" or "Emby"); defaults to the linked one. */
export function friendlyError(err: unknown, server: string = jfName()): string {
  const code = err instanceof Error ? err.message : String(err)
  const J = server
  const messages: Record<string, string> = {
    not_set_up_movies: 'Movie and TV search isn’t set up on this server yet.',
    not_set_up_games: 'Game search isn’t set up on this server yet.',
    not_set_up_books: 'Book search isn’t set up on this server yet.',
    not_set_up_scores: 'Review scores aren’t set up on this server yet.',
    not_set_up_prices: 'Game prices aren’t set up on this server yet.',
    not_set_up_steam: 'Steam isn’t set up on this server yet.',
    app_secret_missing: 'Keys can’t be saved yet: the server’s install key isn’t set.',
    not_allowed: 'Your account can’t do that.',
    seerr_unreachable: 'Couldn’t reach Seerr. Check the address and that it’s online.',
    seerr_login_denied: 'Seerr refused your Plex sign-in. Check your Plex account can sign in to that Seerr.',
    seerr_no_session: 'That address didn’t answer like Seerr.',
    seerr_url_invalid: 'That isn’t a valid address.',
    seerr_url_not_https: 'Seerr needs an https:// address.',
    seerr_url_private: 'That’s a home-network address. Use the one you reach Seerr at from outside.',
    seerr_request_not_allowed: 'Your Seerr account isn’t allowed to make requests.',
    seerr_key_denied: 'Seerr rejected that API key.',
    seerr_key_missing: 'Paste your Seerr API key.',
    plex_not_linked: 'Connect Plex first.',
    plex_unreachable: 'Couldn’t reach Plex. Try again in a moment.',
    plex_token_invalid: 'Plex signed On Deck out. Disconnect and connect again.',
    pin_expired: 'The Plex sign-in timed out. Try again.',
    steam_bad_reply: 'Steam’s sign-in reply looked wrong. Try again.',
    steam_not_verified: 'Steam couldn’t confirm that sign-in. Try again.',
    gog_bad_username: 'That doesn’t look like a GOG username. Use the name in your GOG profile link (gog.com/u/…).',
    gog_not_found: 'GOG has no profile with that username. Check the name in your GOG profile link (gog.com/u/…).',
    gog_private: 'That GOG profile is private. In GOG’s privacy settings, let everyone see your profile, then try again.',
    gog_unavailable: 'Couldn’t reach GOG. Try again in a moment.',
    jellyfin_url_invalid: 'That isn’t a valid address.',
    jellyfin_url_not_https: `${J} needs an https:// address.`,
    jellyfin_url_private: `That’s a home-network address. Use the one you reach ${J} at from outside.`,
    jellyfin_unreachable: `Couldn’t reach ${J}. Check the address and that it’s reachable from outside.`,
    jellyfin_not_jellyfin: `That address didn’t answer like ${J}.`,
    jellyfin_quick_connect_off: 'Quick Connect is off. Turn it on in Jellyfin: Dashboard → General.',
    jellyfin_code_expired: 'The Quick Connect code expired. Try again.',
    jellyfin_sign_in_failed: `${J} didn’t accept the sign-in. Try again.`,
    jellyfin_token_invalid: `${J} signed On Deck out. Disconnect and connect again.`,
    jellyfin_wrong_password: 'Wrong username or password.',
    jellyfin_is_emby: 'That’s an Emby server. Connect it under Emby instead.',
    emby_is_jellyfin: 'That’s a Jellyfin server. Connect it under Jellyfin instead.',
    missing_username: 'Enter your Emby username.',
  }
  if (messages[code]) return messages[code]
  if (code.startsWith('seerr_redirected:'))
    return `That address redirects to ${code.slice(17)}. Use Seerr’s own address, with no sign-in page in front of it.`
  if (code === 'seerr_redirect_loop') return 'That address redirects in a loop. Check it, and your proxy settings.'
  if (code.startsWith('seerr_')) return `Seerr ran into a problem. Try again in a moment. (${code})`
  if (code.startsWith('jellyfin_')) return `${J} ran into a problem. Try again in a moment. (${code})`
  if (/^(Failed to fetch|Load failed|NetworkError)/i.test(code)) return 'Couldn’t reach On Deck. Check your connection.'
  return code || 'Something went wrong. Try again.'
}

/** Waits `ms`, or rejects with "cancelled" as soon as `signal` aborts. */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('cancelled'))
    const t = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(t)
      reject(new Error('cancelled'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** A cancelled poll's in-flight request comes back as an abort error; report it as "cancelled". */
async function poll<T>(signal: AbortSignal, call: () => Promise<T>): Promise<T> {
  try {
    const r = await call()
    if (signal.aborted) throw new Error('cancelled')
    return r
  } catch (err) {
    if (signal.aborted) throw new Error('cancelled')
    throw err
  }
}

// ─── Profile ───────────────────────────────────────────────────────────────

export interface Profile {
  country_code: string
  currency: string
  seerr_url: string | null
  /** Streaming services the user opted in to (normalised names, e.g. "Netflix"). */
  streaming_services: string[]
  /** Linked Steam account (set by the `steam` function after verifying the sign-in). */
  steam_id: string | null
  steam_name: string | null
  /** Ongoing Steam sync: offer newly owned games on Home (Group F2). */
  steam_sync: boolean
  /** Steam app ids already offered / accounted for; null = take a fresh baseline on the next check. */
  steam_seen_appids?: string[] | null
  /** Linked GOG profile (public profile username; set by the `gog` function after checking it can be read). */
  gog_username?: string | null
  /** Ongoing GOG sync: offer newly owned games on Home. */
  gog_sync?: boolean
  /** GOG product ids already offered / accounted for; null = take a fresh baseline on the next check. */
  gog_seen_ids?: string[] | null
  /** Poster chip visibility: { chip: "show" | "hover" | "hide" } (see lib/chips.ts). */
  card_chips: Record<string, 'show' | 'hover' | 'hide'>
  /** Game-price alert switches (missing = on). */
  alert_settings: { price_low?: boolean; deep_discount?: boolean; deep_discount_pct?: number }
  /** Sidebar order (see lib/navLayout.ts). */
  nav_layout: {
    main?: string[]
    types?: string[]
    collections?: string[]
    tabs?: string[]
    hidden?: string[]
    collapsed?: string[]
    pinned?: string[]
  }
  /** When the background refresh last ran for this user (Plex, Seerr, Steam, availability). */
  daily_checked_at?: string | null
  /** The time zone release-day alerts follow (saved from the browser by useTimezoneSync). */
  timezone?: string | null
  /** When each connection last synced (stamped by its function when a sync reaches it; Jellyfin's covers Emby). */
  plex_synced_at?: string | null
  jellyfin_synced_at?: string | null
  steam_synced_at?: string | null
  gog_synced_at?: string | null
}

export function useProfile() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['profile', user?.id],
    enabled: !!user && !!supabase,
    queryFn: async () => {
      const { data, error } = await supabase!
        .from('profiles')
        .select(
          'country_code, currency, seerr_url, streaming_services, card_chips, steam_id, steam_name, steam_sync, gog_username, gog_sync, alert_settings, nav_layout, daily_checked_at, timezone, plex_synced_at, jellyfin_synced_at, steam_synced_at, gog_synced_at',
        )
        .eq('user_id', user!.id)
        .single()
      if (error) throw error
      return data as Profile
    },
  })
}

// Profile writes go one at a time, so two quick changes can't land out of order and undo each other.
let profileWrites: Promise<unknown> = Promise.resolve()
// Re-checking availability after region / services / Seerr changes: one run at a time, started once the
// changes stop for a moment (ticking four services starts one re-check, not four).
let recheckTimer: ReturnType<typeof setTimeout> | undefined
let recheckPrices = false
let recheckRunning: Promise<void> | null = null

function scheduleRecheck(prices: boolean, done: () => void) {
  recheckPrices ||= prices
  clearTimeout(recheckTimer)
  recheckTimer = setTimeout(async () => {
    await recheckRunning
    const withPrices = recheckPrices
    recheckPrices = false
    recheckRunning = (async () => {
      try {
        const before = new Date().toISOString()
        let remaining = await refreshAvailability({ before })
        for (let i = 0; i < 10 && remaining > 0; i++) remaining = await refreshAvailability({ before })
        if (withPrices) {
          let left = await refreshPrices({ before })
          for (let i = 0; i < 5 && left > 0; i++) left = await refreshPrices({ before })
        }
      } catch {
        // best effort; the daily job catches up
      } finally {
        done()
        recheckRunning = null
      }
    })()
  }, 1500)
}

/**
 * Saves profile fields. The change shows at once (the cached profile is updated before the write); if the
 * write fails, the profile is re-read so the screen shows what's really saved, and the error is thrown.
 */
export function useUpdateProfile() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return async (patch: Partial<Profile>) => {
    const key = ['profile', user?.id]
    queryClient.setQueryData<Profile>(key, (p) => (p ? { ...p, ...patch } : p))
    const write = profileWrites.then(async () => {
      const { error } = await supabase!.from('profiles').update(patch).eq('user_id', user!.id)
      if (error) throw error
    })
    profileWrites = write.catch(() => undefined)
    try {
      await write
    } catch (err) {
      await queryClient.invalidateQueries({ queryKey: key })
      throw err
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: key }),
      'country_code' in patch ? queryClient.invalidateQueries({ queryKey: ['providers'] }) : null,
      'seerr_url' in patch ? queryClient.invalidateQueries({ queryKey: ['seerr'] }) : null,
    ])
    // Region, services or Seerr changed → stored availability is out of date; re-check it.
    if ('country_code' in patch || 'streaming_services' in patch || 'seerr_url' in patch) {
      scheduleRecheck('country_code' in patch, () => void queryClient.invalidateQueries({ queryKey: ['library', user?.id] }))
    }
  }
}

// ─── Plex ──────────────────────────────────────────────────────────────────

export interface PlexStatus {
  linked: boolean
  username: string | null
}

/** The Plex servers the linked account can use: yours (owned) and ones shared with you. */
export function usePlexServers(enabled: boolean) {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['plex-servers', user?.id],
    enabled: !!user && !!supabase && enabled,
    staleTime: 30 * 60_000,
    retry: false,
    queryFn: () => callFn<{ servers: { name: string; owned: boolean }[] }>('plex-link', { action: 'servers' }),
  })
}

export function usePlexStatus() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['plex', user?.id],
    enabled: !!user && !!supabase,
    queryFn: () => callFn<PlexStatus>('plex-link', { action: 'status' }),
  })
}

/**
 * Plex PIN sign-in. Opens app.plex.tv in a new window (opened synchronously from the click so it
 * isn't popup-blocked), then polls until the user approves, `signal` aborts (Cancel), or 3 minutes pass.
 * Doesn't rely on `popup.closed`: Plex's page may cut the link to its opener, which makes that unreliable.
 */
export async function linkPlex(signal: AbortSignal): Promise<PlexStatus> {
  const popup = window.open('about:blank', 'plex-auth', 'width=600,height=720')
  try {
    const { pinId, authUrl } = await callFn<{ pinId: number; authUrl: string }>('plex-link', { action: 'start' })
    if (popup) popup.location.href = authUrl
    else window.open(authUrl, '_blank')

    const deadline = Date.now() + 3 * 60_000
    while (Date.now() < deadline) {
      await sleep(2000, signal)
      const result = await poll(signal, () => callFn<PlexStatus>('plex-link', { action: 'check', pinId }, signal))
      if (result.linked) return result
    }
    throw new Error('pin_expired')
  } finally {
    try {
      popup?.close()
    } catch {
      // window already gone or no longer ours
    }
  }
}

export const unlinkPlex = () => callFn<PlexStatus>('plex-link', { action: 'unlink' })

// ─── Jellyfin ──────────────────────────────────────────────────────────────

export interface JellyfinStatus {
  linked: boolean
  username: string | null
  server: string | null
  url: string | null
  /** Jellyfin or Emby (they share one connection). */
  product: JfProduct | null
}

export function useJellyfinStatus() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['jellyfin', user?.id],
    enabled: !!user && !!supabase,
    queryFn: async () => {
      const r = await callFn<JellyfinStatus>('jellyfin', { action: 'status' })
      if (r.linked) setJfProduct(r.product ?? 'jellyfin')
      return r
    },
  })
}

/** Emby (no Quick Connect): signs in with the Emby username and password. Only the token is kept, server-side. */
export const connectEmby = (url: string, username: string, password: string) =>
  callFn<{ linked: boolean; username: string; server: string }>('jellyfin', { action: 'password', url, username, password })

/** Starts Quick Connect: returns the code to enter in Jellyfin (profile → Quick Connect). */
export const startJellyfin = (url: string) => callFn<{ code: string; secret: string; server: string }>('jellyfin', { action: 'start', url })

/** Polls until the code is approved, `signal` aborts (Cancel), or 5 minutes pass. */
export async function waitForJellyfin(url: string, secret: string, signal: AbortSignal): Promise<JellyfinStatus> {
  const deadline = Date.now() + 5 * 60_000
  while (Date.now() < deadline) {
    await sleep(2500, signal)
    const r = await poll(signal, () =>
      callFn<{ linked: boolean; username?: string; server?: string }>('jellyfin', { action: 'check', url, secret }, signal),
    )
    if (r.linked) return { linked: true, username: r.username ?? null, server: r.server ?? null, url, product: 'jellyfin' }
  }
  throw new Error('jellyfin_code_expired')
}

export const unlinkJellyfin = () => callFn<JellyfinStatus>('jellyfin', { action: 'unlink' })

export const testSeerr = (seerrUrl: string) => callFn<{ ok: boolean; seerrUser: string | null }>('seerr', { action: 'test', seerrUrl })

// ─── Where to watch ────────────────────────────────────────────────────────

export interface Provider {
  id: number
  name: string
  logoUrl: string | null
}

export interface Providers {
  country: string
  link: string | null
  stream: Provider[]
  free: Provider[]
}

export interface ServiceOption {
  name: string
  logoUrl: string | null
}

/** All streaming services in a country, most popular first — for the Settings opt-in list. */
export function useServiceList(country: string | undefined) {
  return useQuery({
    queryKey: ['service-list', country],
    enabled: !!country,
    staleTime: 24 * 60 * 60_000,
    queryFn: () => callFn<{ services: ServiceOption[] }>('tmdb', { action: 'provider-list', country }),
  })
}

export type SeerrStatus = 'available' | 'partial' | 'processing' | 'pending' | 'missing'

export type SeerrResult =
  | { configured: false; missing: ('plex' | 'seerr')[] }
  | {
      configured: true
      /** What's on Plex. */
      status: SeerrStatus
      /** An open request exists (awaiting approval or downloading) — independent of `status`. */
      requested: boolean
      /** A download is actually in progress (not just approved / waiting for release). */
      downloading?: boolean
      plexUrl?: string | null
      /** The title on the paired media server (Plex or Jellyfin), when Seerr knows it. */
      mediaUrl?: string | null
      /** This title's page in the user's Seerr. */
      seerrUrl?: string | null
      /** TV only: per-season state for the season picker (specials left out). */
      seasons?: SeasonInfo[]
      /** TV only: at least one season can still be requested. */
      canRequest?: boolean
    }

export interface SeasonInfo {
  number: number
  name: string
  episodes: number | null
  status: SeerrStatus
  requested: boolean
  /** Seerr only accepts seasons with nothing on Plex yet that aren't already requested. */
  requestable: boolean
}

export function tmdbRef(title: Title): { tmdbId: number; mediaType: 'movie' | 'tv' } | null {
  if (!title.sourceKey) return null
  const [mediaType, source, id] = title.sourceKey.split(':')
  if (source !== 'tmdb' || (mediaType !== 'movie' && mediaType !== 'tv')) return null
  return { tmdbId: Number(id), mediaType }
}

export function useProviders(title: Title) {
  const profile = useProfile()
  const ref = tmdbRef(title)
  const country = profile.data?.country_code ?? 'US'
  return useQuery({
    queryKey: ['providers', ref?.mediaType, ref?.tmdbId, country],
    enabled: !!ref && profile.isSuccess,
    staleTime: 60 * 60_000,
    queryFn: () => callFn<Providers>('tmdb', { action: 'providers', ...ref, country }),
  })
}

/** Which Seerr: the one paired with Plex (default) or the one paired with Jellyfin. */
export type SeerrServer = 'plex' | 'jellyfin'

/**
 * `title` may be missing (nothing to look up yet), so a component can call this before it has one.
 * `enabled: false` skips the lookup (e.g. no Jellyfin Seerr set up).
 */
export function useSeerrStatus(title: Title | null | undefined, server: SeerrServer = 'plex', enabled = true) {
  const { user } = useAuth()
  const ref = title ? tmdbRef(title) : null
  return useQuery({
    queryKey:
      server === 'plex' ? ['seerr', user?.id, ref?.mediaType, ref?.tmdbId] : ['seerr', user?.id, ref?.mediaType, ref?.tmdbId, server],
    enabled: !!user && !!ref && enabled,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: () => callFn<SeerrResult>('seerr', { action: 'status', ...ref, server }),
  })
}

export function useRequestOnSeerr(title: Title, server: SeerrServer = 'plex') {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const ref = tmdbRef(title)
  /** TV: `seasons` to request; omitted → every season not already on the server or requested. */
  return async (seasons?: number[]) => {
    const result = await callFn<SeerrResult>('seerr', { action: 'request', ...ref, server, ...(seasons ? { seasons } : {}) })
    const key =
      server === 'plex' ? ['seerr', user?.id, ref?.mediaType, ref?.tmdbId] : ['seerr', user?.id, ref?.mediaType, ref?.tmdbId, server]
    queryClient.setQueryData(key, result)
    return result
  }
}

// ─── Seerr paired with Jellyfin ────────────────────────────────────────────

export interface JellyfinSeerrInfo {
  configured: boolean
  url: string | null
  seerrUser: string | null
}

export function useJellyfinSeerr() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['jellyfin-seerr', user?.id],
    enabled: !!user && !!supabase,
    queryFn: () => callFn<JellyfinSeerrInfo>('seerr', { action: 'jellyfin-info' }),
  })
}

/** Checks the URL and API key against Seerr, then saves them (server-side; the key never comes back). */
export const connectJellyfinSeerr = (seerrUrl: string, apiKey: string) =>
  callFn<{ ok: boolean; seerrUser: string | null; matched: boolean }>('seerr', { action: 'jellyfin-connect', seerrUrl, apiKey })

export const disconnectJellyfinSeerr = () => callFn<{ ok: boolean }>('seerr', { action: 'jellyfin-disconnect' })

export const supportsWhereToWatch = (mediaType: MediaType) => mediaType === 'movie' || mediaType === 'tv'

export type PlexWatch =
  | { configured: false }
  | { configured: true; found: false; reason: 'not_on_plex' | 'not_on_server' | 'no_reachable_server' }
  | {
      configured: true
      found: true
      server: string
      /** Plex: the server's machine id, and every one of your Plex servers that has it (your own first). */
      serverId?: string
      servers?: { id: string; name: string }[]
      /** Jellyfin: the item's page in Jellyfin's web app. */
      itemUrl?: string
      /** TV */
      lastWatched?: { season: number; episode: number } | null
      watchedCount?: number
      plexEpisodes?: number
      /** Episode numbers on the server, per season ({ "1": [1, 2, 3] }). Missing from older function versions. */
      have?: Record<string, number[]>
      /** Of those, the ones you've watched there. */
      seen?: Record<string, number[]>
      /** Movies */
      movie?: { state: 'watched' | 'in_progress' | 'unwatched'; percent: number }
    }

/**
 * The user's Plex watch state for a show (last watched episode) or movie, from the Plex server picked for it
 * (`plexServer`) or else the first that has it. Only runs once Plex is linked, and only when `ask` (lists ask just
 * for the rows that need it).
 */
export function usePlexWatch(item: { title: Title; plexServer?: string }, ask = true) {
  const { user } = useAuth()
  const plex = usePlexStatus()
  const { title, plexServer } = item
  const ref = tmdbRef(title)
  return useQuery({
    queryKey: plexWatchKey(user?.id, ref, plexServer),
    enabled: ask && !!user && !!ref && !!plex.data?.linked,
    staleTime: 10 * 60_000,
    retry: false,
    // Picking another server for the same title keeps the last answer on screen while the new one loads.
    placeholderData: (previous, query) => (query?.queryKey[3] === ref?.tmdbId ? previous : undefined),
    queryFn: () =>
      callFn<PlexWatch>('plex-watch', {
        action: 'sync',
        tmdbId: ref!.tmdbId,
        title: title.title,
        mediaType: ref!.mediaType,
        server: plexServer,
      }),
  })
}

/** The cache key for one title's Plex watch read (shared with the background sync, so neither asks twice). */
export const plexWatchKey = (userId: string | undefined, ref: { mediaType: string; tmdbId: number } | null, server?: string) => [
  'plex-watch',
  userId,
  ref?.mediaType,
  ref?.tmdbId,
  server ?? null,
]

/** The same read from the user's Jellyfin (same result shape). Only runs once Jellyfin is linked. */
export function useJellyfinWatch(title: Title | null | undefined) {
  const { user } = useAuth()
  const jf = useJellyfinStatus()
  const ref = title ? tmdbRef(title) : null
  return useQuery({
    queryKey: ['jellyfin-watch', user?.id, ref?.mediaType, ref?.tmdbId],
    enabled: !!user && !!ref && !!jf.data?.linked,
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: () => callFn<PlexWatch>('jellyfin', { action: 'sync', tmdbId: ref!.tmdbId, title: title!.title, mediaType: ref!.mediaType }),
  })
}

/**
 * The watch history that tracks this title: from the server the user picked for it, else Plex, else Jellyfin
 * (whichever has it). `both`: it's on Plex and Jellyfin, so the title page offers the choice.
 */
export function useTrackedWatch(item: { title: Title; watchSource?: WatchSource; plexServer?: string }) {
  const plex = usePlexWatch(item)
  const jellyfin = useJellyfinWatch(item.title)
  const source = pickSource(item.watchSource, plex.data, jellyfin.data)
  const q = source === 'jellyfin' ? jellyfin : plex
  // Only the first answer: a later refetch (window focus, or one that failed before) keeps what's shown, so the
  // title page doesn't flip between its synced and manual layouts while it asks again.
  const pending = plex.isLoading || jellyfin.isLoading
  const found = (w: PlexWatch | undefined) => !!(w?.configured && w.found)
  return {
    source,
    // With neither tracking it, name the server that answered (e.g. a Jellyfin-only setup's errors).
    name: source
      ? source === 'plex'
        ? 'Plex'
        : jfName()
      : (jellyfin.data?.configured || jellyfin.error) && !(plex.data?.configured || plex.error)
        ? jfName()
        : 'Plex',
    // Until both linked servers have answered, don't settle on one (the progress would flip between them).
    data: pending ? undefined : source ? q.data : (plex.data ?? jellyfin.data),
    isFetching: plex.isFetching || jellyfin.isFetching,
    error: source === 'jellyfin' ? jellyfin.error : source === 'plex' ? plex.error : (plex.error ?? jellyfin.error),
    refetch: () => Promise.all([plex.refetch(), jellyfin.refetch()]),
    both: found(plex.data) && found(jellyfin.data),
    plex,
    jellyfin,
  }
}

/**
 * Where a title's Open / Watch button should go: the server that tracks it (the title page's
 * "Track from" choice), else Plex, else Jellyfin/Emby, whichever has a link. Same order as pickSource.
 * Uses the links the availability check saved; only asks the servers live when one isn't saved yet.
 */
export function useServerLink(item: ServerLinkItem | null | undefined): { href: string; name: string } | undefined {
  return useServerLinkState(item).link
}

type ServerLinkItem = {
  title: Title
  plex?: string | null
  jellyfin?: string | null
  plexLink?: string
  jellyfinLink?: string
  watchSource?: WatchSource
}

/** useServerLink, plus `pending` while a live lookup for the link is still out (so a button can wait for it). */
export function useServerLinkState(item: ServerLinkItem | null | undefined): { link?: { href: string; name: string }; pending: boolean } {
  const onScreen = !!item && (item.title.mediaType === 'tv' || item.title.mediaType === 'movie')
  const wantsJf = item?.watchSource === 'jellyfin'
  const onPlex = onScreen && item!.plex === 'available'
  // Set to track from Jellyfin/Emby: ask it even if stored availability says otherwise (it can lag behind).
  const onJf = onScreen && (item!.jellyfin === 'available' || wantsJf)
  // A live lookup only for the server the button would use, and only when no link is saved for it.
  const needJf = onJf && !item!.jellyfinLink && (wantsJf || !(onPlex && item!.plexLink))
  const needPlex = onPlex && !item!.plexLink && !(wantsJf && item!.jellyfinLink)
  const seerr = useSeerrStatus(needPlex ? item!.title : null)
  const jf = useJellyfinWatch(needJf ? item!.title : null)
  const plexUrl = item?.plexLink ?? (seerr.data?.configured ? (seerr.data.plexUrl ?? undefined) : undefined)
  const jfUrl = item?.jellyfinLink ?? (jf.data?.configured && jf.data.found ? jf.data.itemUrl : undefined)
  const plexLink = onPlex && plexUrl ? { href: plexUrl, name: 'Plex' } : undefined
  const jfLink = onJf && jfUrl ? { href: jfUrl, name: jfName() } : undefined
  return {
    link: wantsJf ? (jfLink ?? plexLink) : (plexLink ?? jfLink),
    pending: (needPlex && seerr.isLoading) || (needJf && jf.isLoading),
  }
}

export type Availability =
  | { state: 'loading' }
  | { state: 'no-sources' } // no Plex/Seerr and no streaming services picked
  | { state: 'available'; via: string[] } // e.g. ["Plex", "Netflix"]
  | { state: 'unavailable' }

/**
 * Is this movie/show watchable through any of the user's sources: on their Plex (fully or partly) or on
 * one of their opted-in streaming services (subscription or free)? Reuses the Where-to-watch queries,
 * so it costs no extra requests.
 */
export function useAvailability(title: Title): Availability {
  const seerr = useSeerrStatus(title)
  const jellyfin = useJellyfinWatch(title)
  const providers = useProviders(title)
  const profile = useProfile()

  const mine = new Set(profile.data?.streaming_services ?? [])
  const plexConfigured = !!seerr.data?.configured
  const jellyfinConfigured = !!jellyfin.data?.configured
  if (profile.isLoading || seerr.isLoading || jellyfin.isLoading || (mine.size > 0 && providers.isLoading)) return { state: 'loading' }
  if (!plexConfigured && !jellyfinConfigured && mine.size === 0) return { state: 'no-sources' }

  const via: string[] = []
  if (seerr.data?.configured && (seerr.data.status === 'available' || seerr.data.status === 'partial')) via.push('Plex')
  if (jellyfin.data?.configured && jellyfin.data.found) via.push(jfName())
  for (const p of [...(providers.data?.stream ?? []), ...(providers.data?.free ?? [])]) {
    if (mine.has(p.name) && !via.includes(p.name)) via.push(p.name)
  }
  return via.length > 0 ? { state: 'available', via } : { state: 'unavailable' }
}
