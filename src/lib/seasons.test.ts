import { describe, expect, it } from 'vitest'
import type { UserItem } from '../types'
import { episodeKey, episodeWatched, holdKey, tickEpisodePatch, watchEpisodePatch } from './seasons'

/** A show with the bare minimum these helpers read. */
const show = (extra: Partial<UserItem> = {}) =>
  ({
    title: { mediaType: 'tv', details: {} },
    tvProgress: null,
    seasonOverrides: {},
    episodeOverrides: {},
    ...extra,
  }) as unknown as UserItem

describe('episodeWatched', () => {
  it('counts everything up to the "watched up to" pointer', () => {
    const it = show({ tvProgress: { season: 1, episode: 3 } })
    expect(episodeWatched(it, 1, 3)).toBe(true)
    expect(episodeWatched(it, 1, 4)).toBe(false)
    expect(episodeWatched(it, 2, 1)).toBe(false)
  })
  it('lets a tick by hand win over the pointer', () => {
    const it = show({ tvProgress: { season: 1, episode: 3 }, episodeOverrides: { [episodeKey(1, 2)]: false, [episodeKey(1, 5)]: true } })
    expect(episodeWatched(it, 1, 2)).toBe(false)
    expect(episodeWatched(it, 1, 5)).toBe(true)
  })
  it('never counts an ignored season', () => {
    const it = show({ tvProgress: { season: 2, episode: 9 }, seasonOverrides: { '1': 'ignored' } as UserItem['seasonOverrides'] })
    expect(episodeWatched(it, 1, 1)).toBe(false)
  })
})

describe('watchEpisodePatch', () => {
  it('moves the pointer for the next episode and drops the ticks it now covers', () => {
    const it = show({ tvProgress: { season: 1, episode: 2 }, episodeOverrides: { [episodeKey(1, 3)]: true } })
    const patch = watchEpisodePatch(it, { season: 1, episode: 4 })
    expect(patch.tvProgress).toEqual({ season: 1, episode: 4 })
    expect(patch.episodeOverrides).toEqual({})
  })
  it('does nothing for an episode that already counts', () => {
    expect(watchEpisodePatch(show({ tvProgress: { season: 1, episode: 5 } }), { season: 1, episode: 2 })).toEqual({})
  })
})

describe('tickEpisodePatch', () => {
  it('drops a tick that matches what the pointer already says', () => {
    const it = show({ tvProgress: { season: 1, episode: 3 }, episodeOverrides: { [episodeKey(1, 2)]: false } })
    expect(tickEpisodePatch(it, 1, 2, true).episodeOverrides).toEqual({})
  })
  it('stores a tick that differs, and a hold when asked', () => {
    const it = show({ tvProgress: { season: 1, episode: 3 } })
    expect(tickEpisodePatch(it, 1, 5, true).episodeOverrides).toEqual({ [episodeKey(1, 5)]: true })
    expect(tickEpisodePatch(it, 1, 5, true, true).episodeOverrides).toEqual({
      [episodeKey(1, 5)]: true,
      [holdKey(1, 5)]: true,
    })
  })
})
