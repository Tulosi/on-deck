// Books: page tracking, switched on per book (user_items.reading). Pages when the book's page count is known;
// otherwise, or when the reader prefers it (ebooks, audiobooks), a percentage.
import type { Reading, UserItem } from '../types'

const DAY_MS = 86_400_000

export function bookPages(item: UserItem): number | undefined {
  const p = (item.title.details as Record<string, unknown> | undefined)?.pages
  return typeof p === 'number' && p > 0 ? p : undefined
}

export interface ReadingState {
  reading: Reading
  /** Page count, when known. */
  pages?: number
  /** Percent read, 0–100. */
  pct: number
  /** Pages left (percentage points when there's no page count). */
  left: number
  /** Shown and typed as a percentage: chosen, or no page count. */
  percent: boolean
  /** Pages (or %) a day since it was started; only after a couple of days of reading. */
  pace?: number
  /** When it'll be done at that pace. */
  doneAround?: Date
}

/** Page tracking for a book when it's switched on, with what follows from it. */
export function readingOf(item: UserItem, now = Date.now()): ReadingState | null {
  const r = item.reading
  if (item.title.mediaType !== 'book' || !r?.on) return null
  const pages = bookPages(item)
  const max = pages ?? 100
  const page = Math.max(0, Math.min(max, r.page))
  const pct = Math.round((page / max) * 100)
  const left = max - page
  const started = item.startedAt ? Date.parse(item.startedAt) : NaN
  const days = (now - started) / DAY_MS
  const pace = Number.isFinite(days) && days >= 2 && page > 0 ? page / days : undefined
  return {
    reading: { ...r, page },
    pages,
    pct,
    left,
    percent: r.unit === 'percent' || !pages,
    pace,
    doneAround: pace && left > 0 ? new Date(now + (left / pace) * DAY_MS) : undefined,
  }
}

/** Where it starts when switched on, or when a book is started again. */
export const freshReading = (unit: Reading['unit'] = 'pages'): Reading => ({ on: true, page: 0, unit, at: new Date().toISOString() })

export const shortDay = (d: Date) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
