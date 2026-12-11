import { filtersToParams, LABELS, sortLabel, type Filters } from './filters'
import { typesLabel, activeCount } from './filters'
import type { MediaType } from '../types'

/**
 * A shared Library view: the filters, group and sort a share link carries. Only these keys are kept (an allowlist,
 * so a filter added later stays private until it's listed here). Everything else needs your own setup (what's on
 * your Plex, deals, Steam Deck…) and can't be worked out by a viewer.
 */
const KEEP = [
  'type',
  'status',
  'priority',
  'rating',
  'score',
  'release',
  'from',
  'to',
  'added',
  'genre',
  'sort',
  'group',
  'sortrev',
  'grouprev',
]

/** What each left-out key is called when the confirmation lists it. */
const LEFT_OUT: Record<string, string> = {
  avail: 'availability',
  coop: 'co-op',
  deck: 'Steam Deck',
  access: 'early access',
  deal: 'deals',
  length: 'length',
  maxprice: 'price limit',
  tvstatus: 'show status',
  tvprogress: 'TV progress',
  archived: 'archived titles',
}

/** Sorts a viewer can't reproduce: they read your play history, prices or episode progress. */
const PRIVATE_SORTS = ['played', 'price', 'discount', 'length', 'progress']

export interface ShareableView {
  /** The canonical query string stored on the link ("" when there is nothing to carry). */
  view: string
  /** Set only when exactly one type is picked, so the link's scope matches. */
  mediaType: MediaType | null
  /** Plain words for what the link won't carry. */
  leftOut: string[]
}

export function shareableView(f: Filters): ShareableView {
  const all = filtersToParams(f)
  const leftOut: string[] = []
  const kept: [string, string][] = []
  for (const [k, v] of all) {
    if (k === 'sort' && PRIVATE_SORTS.includes(v)) leftOut.push(`sort by ${sortLabel(f.sort, f.types).toLowerCase()}`)
    else if (KEEP.includes(k)) kept.push([k, v])
    else if (LEFT_OUT[k]) leftOut.push(LEFT_OUT[k])
  }
  if (f.status.includes('dropped') && !f.neg.status) leftOut.push('dropped titles (never shared)')
  kept.sort(([a], [b]) => a.localeCompare(b))
  return {
    view: new URLSearchParams(kept).toString(),
    mediaType: f.types.length === 1 ? f.types[0] : null,
    leftOut,
  }
}

/** "Games, filtered, grouped by Status, sorted by Score": what a view is, for the shared page and Settings. */
export function describeView(f: Filters): string {
  const parts = [typesLabel(f.types) ?? 'Library']
  if (activeCount(f) > 0) parts.push('filtered')
  if (f.group !== 'none') parts.push(`grouped by ${LABELS.group[f.group]}`)
  if (f.sort !== 'off') parts.push(`sorted by ${sortLabel(f.sort, f.types)}`)
  if (f.sortRev || (f.group !== 'none' && f.groupRev)) parts.push('reversed')
  return parts.join(', ')
}

const FILTER_NAMES: Record<string, string> = {
  status: 'status',
  priority: 'priority',
  rating: 'rating',
  score: 'score at least',
  release: 'release',
  from: 'from year',
  to: 'to year',
  added: 'added',
  genre: 'genre',
}

/** "status: wanted · genre: Action": the filters a view link carries, for Settings (empty when there are none). */
export function describeFilters(view: string): string {
  const p = new URLSearchParams(view)
  return Object.keys(FILTER_NAMES)
    .filter((k) => p.has(k))
    .map((k) => `${FILTER_NAMES[k]}: ${p.get(k)!.split(',').join(', ')}`)
    .join(' · ')
}
