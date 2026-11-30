// The launch link for a game: the platform that tracks it (the title page's "Track from" choice), else Steam,
// else GOG. Same order as pickGameSource.
import type { UserItem } from '../types'
import { gameSourceOf } from './gameSource'
import { gogLaunch } from './gog'
import { steamLaunch, type SteamLink } from './steam'

export function gameLaunch(item: Pick<UserItem, 'title' | 'gameSource' | 'steamPlaytimeMinutes' | 'gogPlaytimeMinutes' | 'steamLastPlayed' | 'gogLastPlayed'>): SteamLink | undefined {
  const { steamAppId, gogId } = item.title
  const source = gameSourceOf(item)
  if (source === 'gog' && gogId) return gogLaunch(gogId)
  if (steamAppId) return steamLaunch(steamAppId)
  // On GOG only (no Steam app id), or on GOG with no Steam link yet.
  if (gogId && item.gogPlaytimeMinutes != null) return gogLaunch(gogId)
  return undefined
}
