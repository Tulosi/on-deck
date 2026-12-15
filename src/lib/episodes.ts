// TV: one season's episode names, air dates and synopses from TMDB, for the episode list in the Tracking card.
import { useQuery } from '@tanstack/react-query'
import { useAuth } from './auth'
import { callFn, tmdbRef } from './integrations'
import { data as backend } from './data'
import type { Title } from '../types'

export interface EpisodeInfo {
  n: number
  name: string | null
  air_date: string | null
  /** TMDB's short synopsis; null when there isn't one (or the function predates it). */
  overview?: string | null
}

/**
 * Fetched when a season is first unfolded, and kept for a day (names and dates rarely change). Signed out (the
 * sample library) there's nothing to ask, so the list shows "Episode N" and no dates.
 */
export function useSeasonEpisodes(title: Title, season: number, enabled: boolean) {
  const { user } = useAuth()
  const ref = tmdbRef(title)
  return useQuery({
    queryKey: ['tmdb-season', ref?.tmdbId, season],
    enabled: enabled && !!user && !!backend && ref?.mediaType === 'tv',
    staleTime: 24 * 60 * 60_000,
    gcTime: 24 * 60 * 60_000,
    retry: 1,
    queryFn: async () => (await callFn<{ episodes: EpisodeInfo[] }>('tmdb', { action: 'season', tmdbId: ref!.tmdbId, season })).episodes,
  })
}
