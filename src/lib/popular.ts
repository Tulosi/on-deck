// Popular picks, for the setup guide's Add a few things and the empty Home: TMDB's weekly trending movies and shows,
// and the PC games most marked Want to Play on IGDB. A type whose service isn't set up (or fails) is just left out. Books
// have no popular list: Hardcover's API documents no trending query (Dec 2026), so books are search only.
import { useQueries } from '@tanstack/react-query'
import { useAuth } from './auth'
import { callFn } from './integrations'
import type { Similar } from './extras'
import type { MediaType } from '../types'

const DAY = 86_400_000
const SOURCES = [
  { type: 'movie', fn: 'tmdb', body: { action: 'popular', type: 'movie' } },
  { type: 'tv', fn: 'tmdb', body: { action: 'popular', type: 'tv' } },
  { type: 'game', fn: 'igdb', body: { action: 'popular' } },
] as const

/** Popular titles for the picked types, taking turns between them so the grid is mixed. */
export function usePopular(types: MediaType[], limit = 12) {
  const { user } = useAuth()
  const wanted = SOURCES.filter((s) => types.includes(s.type))
  const queries = useQueries({
    queries: wanted.map((s) => ({
      queryKey: ['popular', s.type],
      enabled: !!user,
      staleTime: DAY,
      gcTime: DAY,
      retry: 1,
      queryFn: () => callFn<{ results: Similar[] }>(s.fn, s.body).then((r) => r.results),
    })),
  })
  const lists = queries.map((q) => q.data ?? [])
  const mixed: Similar[] = []
  for (let i = 0; mixed.length < limit && lists.some((l) => i < l.length); i++)
    for (const l of lists) if (i < l.length && mixed.length < limit) mixed.push(l[i])
  return { list: mixed, isLoading: queries.some((q) => q.isLoading) }
}
