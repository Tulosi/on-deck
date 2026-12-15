// Talking to the title-source Edge Functions (TMDB, IGDB, Hardcover, Steam, availability, prices): searches, full
// details for one title, and the background refreshes. No React state here, so it stays easy to test and reuse.
import { FunctionsHttpError } from '@supabase/supabase-js'
import type { MediaType } from '../types'
import { supabase } from './supabase'
import type { TitleRow } from './library'

/** Turn a Supabase Functions error into a readable message. */
export async function functionError(error: unknown): Promise<Error> {
  if (error instanceof FunctionsHttpError) {
    const body = await error.context.json().catch(() => null)
    return new Error(body?.error ?? `Request failed (${error.context.status})`)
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
  const { data, error } = await supabase!.functions.invoke('hardcover', { body: { action: 'search', query, limit } })
  if (error) throw await functionError(error)
  return data.results as SearchResult[]
}

/** `fuzzy`: name-contains lookup for near matches (IGDB's normal search needs whole words). */
export async function searchGames(query: string, limit?: number, fuzzy = false): Promise<SearchResult[]> {
  const { data, error } = await supabase!.functions.invoke('igdb', { body: { action: 'search', query, limit, fuzzy } })
  if (error) throw await functionError(error)
  return data.results as SearchResult[]
}

/** Movies and/or TV from TMDB. `type` limits it to one. */
export async function searchTmdb(query: string, type?: 'movie' | 'tv', limit?: number): Promise<SearchResult[]> {
  const { data, error } = await supabase!.functions.invoke('tmdb', { body: { action: 'search', query, type, limit } })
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
  const { data, error } = await supabase!.functions.invoke(fn, { body })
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
  if (!supabase) return { checked: 0, remaining: 0 }
  const { data, error } = await supabase.functions.invoke('availability', { body: { action: 'refresh', ...opts } })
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
  if (!supabase) return { checked: 0, remaining: 0 }
  const { data, error } = await supabase.functions.invoke('prices', { body: { action: 'refresh', ...opts } })
  if (error) throw await functionError(error)
  return { checked: (data?.checked as number) ?? 0, remaining: (data?.remaining as number) ?? 0 }
}

/**
 * Re-fetches a title from its source (TMDB, IGDB, Steam, Hardcover), which updates the stored copy: scores,
 * episodes, and the cover. Never throws.
 */
export async function refreshTitle(sourceKey: string): Promise<void> {
  if (!supabase) return
  const [mediaType, source, id] = sourceKey.split(':')
  await supabase.functions
    .invoke(
      source === 'igdb' || source === 'steam' ? 'igdb' : source === 'hardcover' ? 'hardcover' : 'tmdb',
      source === 'igdb'
        ? { body: { action: 'add', igdbId: Number(id) } }
        : source === 'steam'
          ? { body: { action: 'add', steamAppId: Number(id) } }
          : source === 'hardcover'
            ? { body: { action: 'add', hardcoverId: Number(id) } }
            : { body: { action: 'add', tmdbId: Number(id), mediaType } },
    )
    .catch(() => undefined)
}
