// Which platform tracks a game: plain TypeScript, shared by the app and the Edge Functions.
// A game on both Steam and GOG uses one platform's play time and launch link: the user's choice for that game
// (user_items.watch_source), else Steam, else GOG — whichever has it. "Has it" = the game was found in that
// platform's library (its *_playtime_minutes is set, 0 included).

export type GameSource = 'steam' | 'gog'

export function pickGameSource(
  chosen: GameSource | null | undefined,
  steamMinutes: number | null | undefined,
  gogMinutes: number | null | undefined,
): GameSource | null {
  const has = { steam: steamMinutes != null, gog: gogMinutes != null }
  if (chosen && has[chosen]) return chosen
  if (has.steam) return 'steam'
  if (has.gog) return 'gog'
  return null
}

export const gameSourceName = (s: GameSource) => (s === 'steam' ? 'Steam' : 'GOG')
