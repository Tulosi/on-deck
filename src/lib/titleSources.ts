// Talking to the title-source Edge Functions (TMDB, IGDB, Hardcover, Steam, availability, prices): searches, full
// details for one title, and the background refreshes. No React state here, so it stays easy to test and reuse.
import type { MediaType } from '../types'
import { data as backend } from './data'
import type { TitleRow } from './library'

/**
 * Turn a failed function call into a readable message. A call that got an answer carries the answer as `context` (a
 * Response, as supabase-js's FunctionsHttpError does, and as the self-host driver's errors do); anything else keeps
 * its own message.
 */
export async function functionError(error: unknown): Promise<Error> {
  const context = (error as { context?: Response } | null)?.context
  if (context && typeof context.json === 'function' && typeof context.status === 'number') {
    const body = await context.json().catch(() => null)
    return new Error(body?.error ?? `Request failed (${context.status})`)
  }
  return error instanceof Error ? error : new Error('Request failed')
}

export interface SearchResult {
  mediaType: 'movie' | 'tv' | 'game' | 'book'
  /** Movies/TV (TMDB) */
  tmdbId?: number
  /** Games (IGDB) */
  igdbId?: number
  /** Games IGDB doesn't have yet, from Steam's store */
  steamAppId?: number
  title: string
  year: number | null
  posterUrl: string | null
  overview?: string | null
  rating?: number | null
  /** Games: developer, shown to tell same-named games apart. */
  developer?: string | null
  /** Books (Hardcover) */
  hardcoverId?: number
  author?: string | null
  series?: string | null
  /** Books: page count (search preview). */
  pages?: number | null
}

/** Matches a search result to a title already on deck (`${mediaType}:${source}:${id}`). */
export const resultKey = (r: SearchResult) =>
  r.mediaType === 'game'
    ? r.igdbId
      ? `game:igdb:${r.igdbId}`
      : `game:steam:${r.steamAppId}`
    : r.mediaType === 'book'
      ? `book:hardcover:${r.hardcoverId}`
      : `${r.mediaType}:tmdb:${r.tmdbId}`

export async function searchBooks(query: string, limit?: number): Promise<SearchResult[]> {
  const { data, error } = await backend!.functions.invoke('hardcover', { action: 'search', query, limit })
  if (error) throw await functionError(error)
  return data.results as SearchResult[]
}

/** `fuzzy`: name-contains lookup for near matches (IGDB's normal search needs whole words). */
export async function searchGames(query: string, limit?: number, fuzzy = false): Promise<SearchResult[]> {
  const { data, error } = await backend!.functions.invoke('igdb', { action: 'search', query, limit, fuzzy })
  if (error) throw await functionError(error)
  return data.results as SearchResult[]
}

/** Movies and/or TV from TMDB. `type` limits it to one. */
export async function searchTmdb(query: string, type?: 'movie' | 'tv', limit?: number): Promise<SearchResult[]> {
  const { data, error } = await backend!.functions.invoke('tmdb', { action: 'search', query, type, limit })
  if (error) throw await functionError(error)
  return data.results as SearchResult[]
}

/** Which function fetches a title's full details (and caches it in `titles`), and what to send it. */
export function addRequest(r: { mediaType: MediaType; tmdbId?: number; igdbId?: number; steamAppId?: number; hardcoverId?: number }) {
  return r.mediaType === 'game'
    ? { fn: 'igdb', body: r.igdbId ? { action: 'add', igdbId: r.igdbId } : { action: 'add', steamAppId: r.steamAppId } }
    : r.mediaType === 'book'
      ? { fn: 'hardcover', body: { action: 'add', hardcoverId: r.hardcoverId } }
      : { fn: 'tmdb', body: { action: 'add', tmdbId: r.tmdbId, mediaType: r.mediaType } }
}

/** Full details for one title (cached in `titles`, not added to the library). */
export async function fetchTitle(r: Parameters<typeof addRequest>[0]): Promise<TitleRow> {
  const { fn, body } = addRequest(r)
  const { data, error } = await backend!.functions.invoke(fn, body)
  if (error) throw await functionError(error)
  return data.title as TitleRow
}

/** Asks the server to (re)check availability. Returns how many stale titles are still left. */
export async function refreshAvailability(opts: { titleIds?: string[]; before?: string } = {}): Promise<number> {
  return (await refreshAvailabilityBatch(opts)).remaining
}

/** One batch: how many titles it checked, and how many are still due. */
export async function refreshAvailabilityBatch(
  opts: { titleIds?: string[]; before?: string } = {},
): Promise<{ checked: number; remaining: number }> {
  if (!backend) return { checked: 0, remaining: 0 }
  const { data, error } = await backend!.functions.invoke('availability', { action: 'refresh', ...opts })
  if (error) throw await functionError(error)
  return { checked: (data?.checked as number) ?? 0, remaining: (data?.remaining as number) ?? 0 }
}

/** Asks the server to (re)fetch game prices. Returns how many are still due. */
export async function refreshPrices(opts: { titleIds?: string[]; before?: string } = {}): Promise<number> {
  return (await refreshPricesBatch(opts)).remaining
}

/** One batch: how many titles it checked, and how many are still due. */
export async function refreshPricesBatch(
  opts: { titleIds?: string[]; before?: string } = {},
): Promise<{ checked: number; remaining: number }> {
  if (!backend) return { checked: 0, remaining: 0 }
  const { data, error } = await backend!.functions.invoke('prices', { action: 'refresh', ...opts })
  if (error) throw await functionError(error)
  return { checked: (data?.checked as number) ?? 0, remaining: (data?.remaining as number) ?? 0 }
}

/**
 * Re-fetches a title from its source (TMDB, IGDB, Steam, Hardcover), which updates the stored copy: scores,
 * episodes, and the cover. Never throws.
 */
export async function refreshTitle(sourceKey: string): Promise<void> {
  if (!backend) return
  const [mediaType, source, id] = sourceKey.split(':')
  const fn = source === 'igdb' || source === 'steam' ? 'igdb' : source === 'hardcover' ? 'hardcover' : 'tmdb'
  // A source with no key on this server answers "not set up" every time; ask it once a session, not once per title.
  if (notSetUp.has(fn)) return
  await backend.functions
    .invoke(
      fn,
      source === 'igdb'
        ? { action: 'add', igdbId: Number(id) }
        : source === 'steam'
          ? { action: 'add', steamAppId: Number(id) }
          : source === 'hardcover'
            ? { action: 'add', hardcoverId: Number(id) }
            : { action: 'add', tmdbId: Number(id), mediaType },
    )
    .catch(async (err) => {
      if (/^not_set_up_/.test((await functionError(err)).message)) notSetUp.add(fn)
    })
}

/** Title sources that said they have no key on this server (reset by a page reload). */
const notSetUp = new Set<string>()
