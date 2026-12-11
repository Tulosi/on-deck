import {
  discountOf,
  hoursToBeat,
  lastPlayedOf,
  LABELS,
  normalisedScore,
  priceOf,
  releaseKey,
  titleSortKey,
  watchedShare,
  type SortKey,
} from './filters'
import { formatPrice } from './prices'
import { releaseInfo } from './release'
import type { MediaType, UserItem } from '../types'

/**
 * Sort sections: the bands a sorted list is cut into (A, B, C… for Alphabetical; 90–100%, 80–89% for Score; October,
 * September for Recently added…), with a header each. Only bands that have titles appear, in the order the sort
 * produces them, and the blank one ("No score", "No date"…) is always last, even reversed. Every band is cut from the
 * same value its sort orders by (the accessors in filters.ts), so a title can't sort one way and section another.
 */
export interface Section {
  /** Stable within a sort; the fold key is `sort:<sort>:<key>`. */
  key: string
  label: string
  /** The range a band covers, small and quiet beside the label ("under 10h"). */
  hint?: string
  /** Letters (or years) a merged band stands for; the rail jumps here for each. Just `key` when the band isn't merged. */
  covers?: string[]
  items: UserItem[]
}

/** lastPlayedOf's answer for "started, but no date at all". */
const UNDATED = 1
const DAY = 86_400_000
const BLANK = '—'
const monthName = new Intl.DateTimeFormat(undefined, { month: 'long' })

/** Score bands: ten points wide where scores bunch (60 and up), one band below. */
export const SCORE_FLOORS = [90, 80, 70, 60, 0]

/** A score band's name in the scale the poster shows: Steam % for games, IMDb for film and TV, stars for books; 0–100 across types. */
export function scoreBandLabel(lo: number, type: MediaType | null): string {
  if (type === 'game') return lo === 0 ? 'Below 60%' : lo === 90 ? '90–100%' : `${lo}–${lo + 9}%`
  if (type === 'movie' || type === 'tv') return lo === 0 ? 'Below 6.0' : lo === 90 ? '9.0–10' : `${lo / 10}.0–${lo / 10}.9`
  if (type === 'book') {
    return ({ 90: '4.5–5 ★', 80: '4.0–4.4 ★', 70: '3.5–3.9 ★', 60: '3.0–3.4 ★', 0: 'Below 3.0 ★' } as Record<number, string>)[lo] ?? ''
  }
  return lo === 0 ? 'Below 60 pts' : lo === 90 ? '90–100 pts' : `${lo}–${lo + 9} pts`
}

/** Price bands, lowest first (Price sorts cheapest first). */
const PRICE_FLOORS = [0, 10, 20, 40]

export function sectionsFor(sorted: UserItem[], sort: SortKey, type: MediaType | null): Section[] {
  const now = Date.now()
  const nowD = new Date()
  // Recent dates by how long ago, this year by month, older by year.
  const dateBand = (t: number | null, none: string): [string, string] => {
    if (t == null) return [BLANK, none]
    const d = new Date(t)
    if ((now - t) / DAY <= 7) return ['w', 'This week']
    const ago = nowD.getFullYear() * 12 + nowD.getMonth() - (d.getFullYear() * 12 + d.getMonth())
    if (ago === 0) return ['m', 'Earlier this month']
    if (ago === 1) return ['lm', 'Last month']
    return d.getFullYear() === nowD.getFullYear()
      ? [`m${d.getMonth()}`, monthName.format(d)]
      : [String(d.getFullYear()), String(d.getFullYear())]
  }
  const currency = sorted.find((i) => i.gamePrice?.currency)?.gamePrice?.currency ?? 'USD'
  const money = (n: number) => formatPrice(n, currency).replace(/\.00$/, '')

  const keyOf = (i: UserItem): [string, string, string?] => {
    switch (sort) {
      case 'title': {
        const first =
          [
            ...titleSortKey(i.title.title)
              .normalize('NFD')
              .replace(/[\u0300-\u036f]/g, ''),
          ][0] ?? ''
        const c = first.toUpperCase()
        if (/[A-Z]/.test(c)) return [c, c]
        // Digits and symbols are "#"; any other script (Japanese, Cyrillic…) gets its own "Other".
        return /\p{L}/u.test(first) ? [BLANK, 'Other'] : ['#', '#']
      }
      case 'score': {
        const s = normalisedScore(i)
        if (s == null) return [BLANK, 'No score']
        const lo = SCORE_FLOORS.find((f) => s >= f) ?? 0
        return [String(lo), scoreBandLabel(lo, type)]
      }
      case 'priority':
        return i.priority ? [i.priority, LABELS.priority[i.priority]] : [BLANK, 'No priority']
      case 'added':
        return dateBand(i.addedAt ? Date.parse(i.addedAt) || null : null, 'No date')
      case 'played': {
        const t = lastPlayedOf(i)
        // Started but with no date at all: lastPlayedOf says 1; that's "Earlier", not never.
        return t == null ? [BLANK, 'Not started'] : t <= UNDATED ? ['older', 'Started, no date'] : dateBand(t, '')
      }
      case 'release': {
        const k = releaseKey(i)
        if (!k) return [BLANK, 'No date']
        if (releaseInfo(i.title).preRelease) return ['up', 'Upcoming']
        // Recent years one by one; older ones by decade, as GOG Galaxy does.
        const y = Number(k.slice(0, 4))
        return y >= 2010 ? [String(y), String(y)] : [`d${Math.floor(y / 10)}`, `${Math.floor(y / 10) * 10}s`]
      }
      case 'length': {
        const h = hoursToBeat(i)
        if (h == null) return [BLANK, 'No length']
        return h < 10
          ? ['s', 'Short', 'under 10h']
          : h < 30
            ? ['m', 'Medium', '10–30h']
            : h < 60
              ? ['l', 'Long', '30–60h']
              : ['e', 'Epic', '60h+']
      }
      case 'price': {
        const p = priceOf(i)
        if (p == null) return [BLANK, 'No price']
        if (p === 0) return ['free', 'Free']
        const lo = [...PRICE_FLOORS].reverse().find((f) => p >= f && f > 0) ?? 0
        const next = PRICE_FLOORS[PRICE_FLOORS.indexOf(lo) + 1]
        return lo === 0
          ? ['p0', `Under ${money(PRICE_FLOORS[1])}`]
          : next
            ? [`p${lo}`, `${money(lo)}–${money(next)}`]
            : [`p${lo}`, `${money(lo)} and up`]
      }
      case 'discount': {
        const d = discountOf(i)
        if (d == null) return i.gamePrice?.isFree ? ['free', 'Free'] : [BLANK, 'No price']
        const pct = Math.floor(d)
        if (pct <= 0) return ['none', 'Not on sale']
        const lo = Math.min(80, Math.floor(pct / 20) * 20)
        return [`d${lo}`, lo === 80 ? '80% off and up' : `${lo === 0 ? 1 : lo}–${lo + 19}% off`]
      }
      case 'progress': {
        const share = watchedShare(i)
        if (share == null) return [BLANK, 'No episodes yet']
        if (share >= 1) return ['100', 'Caught up']
        if (share <= 0) return ['0', 'Not started']
        const pct = Math.max(1, Math.floor(share * 100))
        const lo = pct >= 80 ? 80 : pct >= 60 ? 60 : pct >= 40 ? 40 : pct >= 20 ? 20 : 1
        return [String(lo), `${lo}–${lo === 1 ? 19 : lo + 19}%`]
      }
      default:
        return ['all', '']
    }
  }

  const map = new Map<string, Section>()
  for (const i of sorted) {
    const [key, label, hint] = keyOf(i)
    if (!map.has(key)) map.set(key, { key, label, hint, items: [] })
    map.get(key)!.items.push(i)
  }
  const out = [...map.values()]
  const blank = out.findIndex((s) => s.key === BLANK)
  if (blank >= 0) out.push(out.splice(blank, 1)[0])
  return mergeSparse(out, sort)
}

/** The A–Z rail's order: "#" first, the "Other" scripts last. */
export const RAIL_LETTERS = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', BLANK]

/** A band with fewer titles than this joins its neighbours, so a small library isn't a header per title. */
const MIN_BAND = 4

/**
 * Sparse neighbours become one band: B, E, G, H → "B–H" while each has only a title or two. Letters merge with
 * letters, single years with single years and decades with decades; "#", "Other", "Upcoming" and the blank band
 * stay as they are. A big library keeps one band per letter, since every letter reaches the minimum.
 */
export function mergeSparse(sections: Section[], sort: SortKey): Section[] {
  const kind = (s: Section): string | null => {
    if (sort === 'title') return /^[A-Z]$/.test(s.key) ? 'letter' : null
    if (sort === 'release') return /^\d{4}$/.test(s.key) ? 'year' : /^d\d+$/.test(s.key) ? 'decade' : null
    return null
  }
  const label = (run: Section[]) => {
    const labels = run.map((r) => r.label).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    return labels[0] === labels[labels.length - 1] ? labels[0] : `${labels[0]}–${labels[labels.length - 1]}`
  }
  const out: Section[] = []
  let run: Section[] = []
  const count = (r: Section[]) => r.reduce((n, x) => n + x.items.length, 0)
  const flush = () => {
    if (!run.length) return
    out.push(
      run.length === 1
        ? run[0]
        : { key: run[0].key, label: label(run), covers: run.flatMap((r) => r.covers ?? [r.key]), items: run.flatMap((r) => r.items) },
    )
    run = []
  }
  for (const s of sections) {
    const k = kind(s)
    if (!k || (run.length && kind(run[0]) !== k)) flush()
    if (!k) {
      out.push(s)
      continue
    }
    run.push(s)
    if (count(run) >= MIN_BAND) flush()
  }
  // A short tail joins the band before it (when it's the same kind), or stands alone.
  if (run.length) {
    const prev = out[out.length - 1]
    if (prev && kind(prev) === kind(run[0])) {
      out[out.length - 1] = {
        key: prev.key,
        label: label([prev, ...run]),
        covers: [...(prev.covers ?? [prev.key]), ...run.flatMap((r) => r.covers ?? [r.key])],
        items: [...prev.items, ...run.flatMap((r) => r.items)],
      }
    } else flush()
  }
  return out
}

const shortDate = (t: number) => {
  const d = new Date(t)
  return new Intl.DateTimeFormat(
    undefined,
    d.getFullYear() === new Date().getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' },
  ).format(d)
}

/** The value a sort orders by, as short text for a List row ("Steam 96%", "~14h to beat"), or null when it has none (or says it itself). */
export function sortValueText(i: UserItem, sort: SortKey): string | null {
  switch (sort) {
    case 'score': {
      const sc = i.title.score
      if (sc) return `${sc.label} ${sc.value}`
      return i.title.ratings?.imdb ? `IMDb ${i.title.ratings.imdb}` : null
    }
    case 'priority':
      return i.priority ? `${LABELS.priority[i.priority]} priority` : null
    case 'added':
      return i.addedAt ? `Added ${shortDate(Date.parse(i.addedAt))}` : null
    case 'played': {
      const t = lastPlayedOf(i)
      const verb = i.title.mediaType === 'game' ? 'Played' : i.title.mediaType === 'book' ? 'Read' : 'Watched'
      return t && t > UNDATED ? `${verb} ${shortDate(t)}` : null
    }
    case 'release': {
      const d = i.title.releaseDate
      const t = d && /^\d{4}-\d{2}-\d{2}/.test(d) ? Date.parse(d) : NaN
      return Number.isFinite(t) ? shortDate(t) : i.title.year ? String(i.title.year) : null
    }
    case 'length': {
      const h = hoursToBeat(i)
      return h == null ? null : `~${Math.round(h)}h to beat`
    }
    case 'price': {
      const p = priceOf(i)
      return p === 0 ? 'Free' : (i.price?.amount ?? null)
    }
    case 'discount': {
      const d = discountOf(i)
      return d && d >= 1 ? `−${Math.floor(d)}%` : null
    }
    case 'progress': {
      const w = watchedShare(i)
      return w == null ? null : `${Math.floor(w * 100)}% watched`
    }
    default:
      return null
  }
}
