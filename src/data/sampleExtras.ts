// SAMPLE DATA: trailers and "More like this" for the sample library, so signed-out visitors see what the title
// pages and Home show once you sign in. Trailers are the titles' real YouTube videos (each one checked to be the
// right film, show or game); the similar titles are the sample's own, so every cover and link is real.
import type { Extras, Similar } from '../lib/extras'
import type { Title, UserItem } from '../types'

const TRAILERS: Record<string, { key: string; name: string }[]> = {
  'Dune: Part Two': [{ key: 'Way9Dexny3w', name: 'Official Trailer' }],
  Severance: [{ key: 'xEQP4VVuyrY', name: 'Official Trailer' }],
  'Baldur’s Gate 3': [{ key: '1T22wNvoNiU', name: 'Official Launch Trailer' }],
  'The Bear': [{ key: 'y-cqqAJIXhs', name: 'Trailer' }],
  'Stardew Valley': [{ key: 'ot7uXNQskhs', name: 'Trailer' }],
  'It Takes Two': [{ key: 'ohClxMmNLQQ', name: 'Official Reveal Trailer' }],
  'Hades II': [{ key: 'l-iHDj3EwdI', name: 'Reveal Trailer' }],
  'The Zone of Interest': [{ key: 'r-vfg3KkV54', name: 'Official Trailer' }],
}

/** What a sample title's extras would be: its trailer, and other sample titles of the same type with a cover. */
export function sampleExtras(title: Title, items: UserItem[]): Extras {
  const similar: Similar[] = items
    .filter((i) => i.title.id !== title.id && i.title.mediaType === title.mediaType && i.title.coverUrl)
    .slice(0, 10)
    .map((i) => ({
      mediaType: i.title.mediaType,
      source: 'sample',
      sourceId: i.title.id,
      title: i.title.title,
      year: i.title.year ?? null,
      posterUrl: i.title.coverUrl!,
    }))
  return { videos: TRAILERS[title.title] ?? [], similar }
}
