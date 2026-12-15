import { describe, expect, it } from 'vitest'
import type { UserItem } from '../types'
import { addedAsDone, buckets, events, hoursOf, rangeStart, startOfDay } from './statsData'

const item = (mediaType: string, details: Record<string, unknown> = {}, extra: Partial<UserItem> = {}) =>
  ({ title: { mediaType, details }, progress: 'wanted', ...extra }) as unknown as UserItem

describe('hoursOf', () => {
  it('uses runtime for movies and falls back to two hours', () => {
    expect(hoursOf(item('movie', { runtime: 90 }), true)).toBe(1.5)
    expect(hoursOf(item('movie'), true)).toBe(2)
  })
  it('counts a finished show as all its episodes at 45 minutes', () => {
    expect(hoursOf(item('tv', { number_of_episodes: 8 }), true)).toBe(6)
  })
  it('estimates a book from its page count', () => {
    expect(hoursOf(item('book', { pages: 400 }), false)).toBe(10)
    expect(hoursOf(item('book'), false)).toBe(350 / 40)
  })
})

describe('events', () => {
  const at = (iso: string) => new Date(iso).toISOString()
  it('skips titles added already finished (imports)', () => {
    const imported = item(
      'movie',
      {},
      { addedAt: at('2026-01-01T10:00:00Z'), completedAt: at('2026-01-01T10:01:00Z'), progress: 'completed' },
    )
    expect(addedAsDone(imported)).toBe(true)
    expect(events([imported])).toEqual({ finishes: [], adds: [] })
  })
  it('counts earlier completions and the latest one separately', () => {
    const rewatched = item(
      'movie',
      { runtime: 60 },
      {
        addedAt: at('2025-01-01T00:00:00Z'),
        pastCompletions: [at('2025-02-01T00:00:00Z')],
        completedAt: at('2026-03-01T00:00:00Z'),
        progress: 'completed',
      },
    )
    const { finishes, adds } = events([rewatched])
    expect(adds).toHaveLength(1)
    expect(finishes).toHaveLength(2)
    expect(finishes.every((f) => f.kind === 'movie' && f.hours === 1)).toBe(true)
  })
})

describe('rangeStart', () => {
  const today = new Date(2026, 11, 15)
  it('picks a unit that suits the range', () => {
    expect(rangeStart('30d', today, today).unit).toBe('day')
    expect(rangeStart('90d', today, today).unit).toBe('week')
    expect(rangeStart('12m', today, today).unit).toBe('month')
  })
  it('starts "year" on 1 January and "30d" 29 days back', () => {
    expect(rangeStart('year', today, today).start).toEqual(new Date(2026, 0, 1))
    expect(rangeStart('30d', today, today).start).toEqual(new Date(2026, 10, 16))
  })
  it('starts "all" at the earliest event', () => {
    expect(rangeStart('all', today, new Date(2024, 5, 20, 13)).start).toEqual(new Date(2024, 5, 20))
  })
})

describe('buckets', () => {
  const today = new Date(2026, 11, 15)
  it('makes one bucket per day, empty ones included, and sums events into them', () => {
    const start = new Date(2026, 11, 10)
    const out = buckets(
      start,
      today,
      'day',
      [{ at: new Date(2026, 11, 12, 18), kind: 'game', hours: 4.4, item: item('game') }],
      [{ at: new Date(2026, 11, 12, 9), kind: 'game' }],
    )
    expect(out).toHaveLength(6)
    const hit = out.find((b) => b.finished === 1)!
    expect(hit).toMatchObject({ added: 1, game: 1, movie: 0, hours: 4 })
    expect(out.filter((b) => b.finished === 0)).toHaveLength(5)
  })
  it('groups days into weeks starting Monday', () => {
    const out = buckets(new Date(2026, 11, 1), today, 'week', [], [])
    expect(out[0].long).toMatch(/^Week of /)
    expect(out.length).toBeLessThanOrEqual(4)
  })
  it('puts years on the first and January labels when months span years', () => {
    const out = buckets(new Date(2025, 10, 1), new Date(2026, 1, 10), 'month', [], [])
    expect(out).toHaveLength(4)
    expect(out[0].label).toMatch(/25/)
    expect(out[1].label).not.toMatch(/\d/)
    expect(out[2].label).toMatch(/26/)
  })
  it('exports startOfDay that drops the time', () => {
    expect(startOfDay(new Date(2026, 0, 1, 15, 30))).toEqual(new Date(2026, 0, 1))
  })
})
