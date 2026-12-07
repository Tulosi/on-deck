// Title page extras, asked for when the page opens and not stored: trailers (YouTube) and "More like this".
// Movies / TV from TMDB, games from IGDB, books from Hardcover (the rest of the series, then more by the author).
import { useQuery } from '@tanstack/react-query'
import { useAuth } from './auth'
import { callFn } from './integrations'
import { useItems } from './library'
import { sampleExtras } from '../data/sampleExtras'
import type { MediaType, Title } from '../types'

export interface Video {
  /** YouTube video id. */
  key: string
  name: string
}

export interface Similar {
  mediaType: MediaType
  source: string
  sourceId: string
  title: string
  year: number | null
  posterUrl: string
  /** Books: "Series #2". */
  note?: string
}

export interface Extras {
  videos: Video[]
  similar: Similar[]
}

const DAY = 86_400_000

/** The request for a title's extras, from its source key ("movie:tmdb:438631"); null when there's no source for it. */
function request(title: Title): { fn: string; body: Record<string, unknown> } | null {
  const [type, source, id] = (title.sourceKey ?? '').split(':')
  const n = Number(id)
  if (!Number.isInteger(n) || n <= 0) return null
  if (source === 'tmdb' && (type === 'movie' || type === 'tv'))
    return { fn: 'tmdb', body: { action: 'extras', tmdbId: n, mediaType: type } }
  if (source === 'igdb') return { fn: 'igdb', body: { action: 'extras', igdbId: n } }
  if (source === 'hardcover') return { fn: 'hardcover', body: { action: 'extras', hardcoverId: n } }
  return null
}

/** Trailers and similar titles for a title page. Signed out, the sample library's own (see sampleExtras). */
export function useExtras(title: Title) {
  const { user } = useAuth()
  const { allItems, isSample } = useItems()
  const req = request(title)
  const query = useQuery({
    queryKey: ['extras', title.sourceKey],
    enabled: !!user && !!req,
    staleTime: DAY,
    gcTime: 7 * DAY,
    retry: 1,
    queryFn: () => callFn<Extras>(req!.fn, req!.body),
  })
  return isSample ? { data: sampleExtras(title, allItems) } : query
}

export const similarKey = (s: Pick<Similar, 'mediaType' | 'source' | 'sourceId'>) => `${s.mediaType}:${s.source}:${s.sourceId}`
