// The launch link for a game, only when a linked library says you own it there (Steam or GOG sync records play
// time for every game in the library, 0 included): the platform that tracks it (the title page's "Track from"
// choice), else Steam, else GOG. Same order as pickGameSource. A game you only marked as owned (bought elsewhere,
// or a store page) gets no Launch, since there may be nothing to launch.
import type { UserItem } from '../types'
import { gameSourceOf } from './gameSource'
import { gogLaunch } from './gog'
import { steamLaunch, type SteamLink } from './steam'

export function gameLaunch(
  item: Pick<UserItem, 'title' | 'gameSource' | 'steamPlaytimeMinutes' | 'gogPlaytimeMinutes' | 'steamLastPlayed' | 'gogLastPlayed'>,
): SteamLink | undefined {
  const { steamAppId, gogId } = item.title
  const onSteam = !!steamAppId && item.steamPlaytimeMinutes != null
  const onGog = !!gogId && item.gogPlaytimeMinutes != null
  if (onGog && gameSourceOf(item) === 'gog') return gogLaunch(gogId)
  if (onSteam) return steamLaunch(steamAppId)
  if (onGog) return gogLaunch(gogId)
  return undefined
}
