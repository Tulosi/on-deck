// Stats arithmetic, kept apart from the page: hour estimates, finish/add events, date ranges and chart buckets.
import { hoursToBeat } from './filters'
import { completion, seasonsOf } from './seasons'
import { playedOf } from './gameSource'
import type { MediaType, UserItem } from '../types'

// ─── Estimates ─────────────────────────────────────────────────────────────────────────────────────────────
export const num = (v: unknown) => (typeof v === 'number' && v > 0 ? v : null)
export const EPISODE_MINUTES = 45
export const PAGES_PER_HOUR = 40

/**
 * Rough hours a title takes. A finished title prefers what you actually spent (Steam playtime); a waiting one
 * counts only what's left (episodes not yet watched, time to beat less what you've played).
 */
export function hoursOf(i: UserItem, finished: boolean): number {
  const d = i.title.details ?? {}
  switch (i.title.mediaType) {
    case 'movie':
      return (num(d.runtime) ?? 120) / 60
    case 'tv': {
      const all = num(d.number_of_episodes) ?? 10
      if (finished) return (all * EPISODE_MINUTES) / 60
      const seasons = seasonsOf(i)
      const c = seasons.length ? completion(i, seasons) : null
      const left = c && c.aired ? Math.max(0, c.aired - c.watched - c.ignored) : all
      return (left * EPISODE_MINUTES) / 60
    }
    case 'game': {
      const played = num(playedOf(i).minutes)
      if (finished && played) return played / 60
      const total = hoursToBeat(i) ?? 20
      // At least a tenth of the estimate stays: being past the usual time doesn't mean it's done.
      return played ? Math.max(total * 0.1, total - played / 60) : total
    }
    case 'book':
      return (num(d.pages) ?? 350) / PAGES_PER_HOUR
  }
}

export const isWaiting = (i: UserItem) =>
  !i.archivedAt && (i.progress === 'wanted' || i.progress === 'in_progress' || i.progress === 'stalled')

// ─── Days ──────────────────────────────────────────────────────────────────────────────────────────────────
export const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
export type Finish = { at: Date; kind: MediaType; hours: number; item: UserItem }
export type Add = { at: Date; kind: MediaType }

/**
 * Added as already done: finished within a couple of minutes of being added, with no earlier finishes. That's
 * what an import of your watch history (or logging something you've just seen) looks like. These never sat on
 * the list, so they're left out of adds, finishes and your pace; otherwise one import day swamps every chart.
 */
export const ADDED_DONE_MS = 2 * 60 * 1000
export const addedAsDone = (i: UserItem) =>
  !i.pastCompletions?.length && !!i.addedAt && !!i.completedAt && Math.abs(+new Date(i.completedAt) - +new Date(i.addedAt)) < ADDED_DONE_MS

export function events(all: UserItem[]) {
  const finishes: Finish[] = []
  const adds: Add[] = []
  for (const i of all) {
    if (addedAsDone(i)) continue
    const kind = i.title.mediaType
    if (i.addedAt) adds.push({ at: new Date(i.addedAt), kind })
    const dates = [...(i.pastCompletions ?? [])]
    if (i.progress === 'completed' && i.completedAt) dates.push(i.completedAt)
    // Only the latest finish knows the Steam hours; earlier ones use the estimate.
    dates.forEach((at, n) => finishes.push({ at: new Date(at), kind, hours: hoursOf(i, n === dates.length - 1), item: i }))
  }
  return { finishes: finishes.filter((f) => !isNaN(+f.at)), adds: adds.filter((a) => !isNaN(+a.at)) }
}

export type Range = '30d' | '90d' | '12m' | 'year' | 'all'
export type Unit = 'day' | 'week' | 'month'
/** "Nothing finished in …" */
export const RANGE_PHRASE: Record<Range, string> = {
  '30d': 'the last 30 days',
  '90d': 'the last 90 days',
  '12m': 'the last 12 months',
  year: 'this year',
  all: 'all time',
}
export const RANGES: { id: Range; label: string; short: string }[] = [
  { id: '30d', label: '30 days', short: '30d' },
  { id: '90d', label: '90 days', short: '90d' },
  { id: '12m', label: '12 months', short: '12m' },
  { id: 'year', label: 'This year', short: String(new Date().getFullYear()) },
  { id: 'all', label: 'All time', short: 'All' },
]

export function rangeStart(range: Range, today: Date, earliest: Date): { start: Date; unit: Unit } {
  const s = new Date(today)
  if (range === '30d') s.setDate(s.getDate() - 29)
  else if (range === '90d') s.setDate(s.getDate() - 89)
  else if (range === '12m') s.setMonth(s.getMonth() - 11, 1)
  else if (range === 'year') s.setMonth(0, 1)
  else return { start: startOfDay(earliest < today ? earliest : today), unit: 'month' }
  return { start: s, unit: range === '30d' ? 'day' : range === '90d' ? 'week' : 'month' }
}

export const fmtMonth = new Intl.DateTimeFormat(undefined, { month: 'short' })
export const fmtMonthYear = new Intl.DateTimeFormat(undefined, { month: 'short', year: '2-digit' })
export const fmtMonthLong = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' })
export const fmtDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

export type Bucket = {
  key: string
  label: string
  long: string
  added: number
  finished: number
  hours: number
  backlog?: number
} & Record<MediaType, number>

export function bucketOf(d: Date, unit: Unit, spansYears: boolean) {
  if (unit === 'day') return { key: dayKey(d), label: fmtDay.format(d), long: fmtDay.format(d) }
  if (unit === 'week') {
    const s = startOfDay(d)
    s.setDate(s.getDate() - ((s.getDay() + 6) % 7))
    return { key: dayKey(s), label: fmtDay.format(s), long: `Week of ${fmtDay.format(s)}` }
  }
  return {
    key: `${d.getFullYear()}-${d.getMonth()}`,
    label: (spansYears ? fmtMonthYear : fmtMonth).format(d),
    long: fmtMonthLong.format(d),
  }
}

/** Every period from start to today (empty ones included, so the axis doesn't skip), with the events in it. */
export function buckets(start: Date, today: Date, unit: Unit, finishes: Finish[], adds: Add[]): Bucket[] {
  const spansYears = start.getFullYear() !== today.getFullYear()
  const map = new Map<string, Bucket>()
  for (let d = startOfDay(start); d <= today; d.setDate(d.getDate() + 1)) {
    const b = bucketOf(d, unit, spansYears)
    if (!map.has(b.key)) map.set(b.key, { ...b, added: 0, finished: 0, hours: 0, movie: 0, tv: 0, game: 0, book: 0 })
  }
  for (const a of adds) {
    const b = map.get(bucketOf(a.at, unit, spansYears).key)
    if (b) b.added++
  }
  for (const f of finishes) {
    const b = map.get(bucketOf(f.at, unit, spansYears).key)
    if (!b) continue
    b.finished++
    b[f.kind]++
    b.hours += f.hours
  }
  for (const b of map.values()) b.hours = Math.round(b.hours)
  const out = [...map.values()]
  // Months across two years: "Nov 25", then plain "Dec", "Jan 26", "Feb"… so a year of labels fits a half-width card.
  if (unit === 'month' && spansYears)
    out.forEach((b, i) => {
      const [y, m] = b.key.split('-').map(Number)
      const d = new Date(y, m, 1)
      b.label = i === 0 || m === 0 ? fmtMonthYear.format(d) : fmtMonth.format(d)
    })
  return out
}
