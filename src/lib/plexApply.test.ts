import { describe, expect, it } from 'vitest'
import { plexPatch, type PlexItemState } from '../../supabase/functions/_shared/plexApply'

const silo = (extra: Partial<PlexItemState> = {}): PlexItemState => ({
  mediaType: 'tv',
  progress: 'in_progress',
  tvProgress: { season: 3, episode: 10 },
  plexSync: true,
  ...extra,
})

describe('plexPatch when the server gives back nothing useful', () => {
  it('keeps saved progress when the episode list came back empty', () => {
    const empty = { configured: true, found: true, lastWatched: null, plexEpisodes: 0, have: {}, seen: {} }
    expect(plexPatch(silo(), empty)).toBeNull()
  })
  it('keeps saved progress when only an empty "have" is known', () => {
    expect(plexPatch(silo(), { configured: true, found: true, lastWatched: null, have: {}, seen: {} })).toBeNull()
  })
  it('does nothing for a server that is not configured, not found, or missing', () => {
    expect(plexPatch(silo(), null)).toBeNull()
    expect(plexPatch(silo(), { configured: true, found: false })).toBeNull()
    expect(plexPatch(silo(), { configured: false })).toBeNull()
  })
})

describe('plexPatch when the server answers properly', () => {
  it('still follows a real "nothing watched" (episodes listed, none watched)', () => {
    const w = { configured: true, found: true, lastWatched: null, plexEpisodes: 3, have: { '1': [1, 2, 3] }, seen: {} }
    expect(plexPatch(silo(), w)?.tvProgress).toBeNull()
  })
  it('moves forward to what was watched', () => {
    const w = {
      configured: true,
      found: true,
      lastWatched: { season: 3, episode: 10 },
      plexEpisodes: 30,
      have: { '3': [10] },
      seen: { '3': [10] },
    }
    expect(plexPatch(silo({ tvProgress: null, progress: 'wanted' }), w)).toMatchObject({
      tvProgress: { season: 3, episode: 10 },
      progress: 'in_progress',
    })
  })
})
