// Games on Steam and/or GOG: which platform's play time counts (see supabase/functions/_shared/gameSource.ts).
import type { UserItem } from '../types'
import { pickGameSource, type GameSource } from '../../supabase/functions/_shared/gameSource.ts'

export { gameSourceName, type GameSource } from '../../supabase/functions/_shared/gameSource.ts'

type Playable = Pick<UserItem, 'gameSource' | 'steamPlaytimeMinutes' | 'steamLastPlayed' | 'gogPlaytimeMinutes' | 'gogLastPlayed'>

/** The platform that tracks this game: the one picked on the title page, else Steam, else GOG (whichever has it). */
export const gameSourceOf = (item: Playable): GameSource | null =>
  pickGameSource(item.gameSource, item.steamPlaytimeMinutes, item.gogPlaytimeMinutes)

/** On both Steam and GOG, so the title page offers the choice. */
export const onBothStores = (item: Playable) => item.steamPlaytimeMinutes != null && item.gogPlaytimeMinutes != null

/**
 * Play time and last played from the tracking platform. `minutes` undefined = not in a linked library (Steam's
 * fields are used then, as before GOG, so sample data and older rows behave the same).
 */
export function playedOf(item: Playable): { source: GameSource | null; minutes?: number; lastPlayed?: string } {
  const source = gameSourceOf(item)
  if (source === 'gog') return { source, minutes: item.gogPlaytimeMinutes, lastPlayed: item.gogLastPlayed }
  return { source, minutes: item.steamPlaytimeMinutes, lastPlayed: item.steamLastPlayed }
}
