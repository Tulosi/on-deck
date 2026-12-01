import { useEffect, useLayoutEffect, useRef, useState } from 'react'

/** How long a removed entry stays to animate out (matches `.leave-x` / `.leave-y` in index.css). */
export const LEAVE_MS = 240

/**
 * For an element folding away with `.leave-y`: also close the space between it and the sibling below it (or, if it's
 * the last, above it) over the same time, so nothing jumps when it's finally removed. That space comes from the
 * parent (space-y margins, a grid gap), which the element's own height animating to 0 doesn't touch. Siblings beside
 * it (a two-column grid) leave nothing to close. Returns an undo, for once the element is gone (a grid's gap must
 * come back for next time) or if it stays after all.
 */
export function closeGap(el: HTMLElement): () => void {
  const me = el.getBoundingClientRect()
  const below = el.nextElementSibling?.getBoundingClientRect()
  const above = el.previousElementSibling?.getBoundingClientRect()
  const overlaps = (r: DOMRect) => r.left < me.right && r.right > me.left
  let gap = 0
  let side: 'marginBottom' | 'marginTop' = 'marginBottom'
  if (below && overlaps(below) && below.top >= me.bottom - 1) gap = below.top - me.bottom
  else if (above && overlaps(above) && above.bottom <= me.top + 1) {
    gap = me.top - above.bottom
    side = 'marginTop'
  }
  if (gap <= 0) return () => {}
  const timing = {
    duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : LEAVE_MS,
    easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
    fill: 'forwards' as const,
  }
  const parent = el.parentElement!
  const ps = getComputedStyle(parent)
  const rowGap = parseFloat(ps.rowGap) || 0
  // A grid or flex gap: a negative margin can't eat into it (the track stops at 0), so the parent's gap closes instead.
  const anim =
    /grid|flex/.test(ps.display) && rowGap > 0
      ? parent.animate([{ rowGap: `${rowGap}px` }, { rowGap: `${Math.max(0, rowGap - gap)}px` }], timing)
      : el.animate([{ [side]: getComputedStyle(el)[side] }, { [side]: `${(parseFloat(getComputedStyle(el)[side]) || 0) - gap}px` }], timing)
  return () => anim.cancel()
}

export interface Shown<T> {
  item: T
  key: string
  leaving: boolean
}

/**
 * Keeps entries that just left `list` on screen for LEAVE_MS, flagged `leaving`, at the place they had, so they
 * can shrink away while the rest close the gap. Entries that come back while leaving simply stay.
 *
 * The leavers are worked out while rendering (not in an effect afterwards), so the render where the list changes
 * already includes them. Otherwise a list that empties would render nothing for a moment: its row would leave the
 * page and come straight back as a new element, which flashed.
 */
export function useLeaving<T>(list: T[], keyOf: (item: T) => string, reset = ''): Shown<T>[] {
  const sig = list.map(keyOf).join('\n')
  const [prev, setPrev] = useState({ sig, list, reset })
  const [leaving, setLeaving] = useState<{ item: T; key: string; index: number; at: number }[]>([])
  // The latest items, so a leaver shows as it last was (not as it was when the keys last changed).
  const latest = useRef(list)
  useLayoutEffect(() => {
    latest.current = list
  })

  if (reset !== prev.reset) {
    // A new filter: the list is simply a different list now. Holding the old entries while the new ones come in
    // would make it longer for a moment, pushing everything below it down and back.
    setPrev({ sig, list, reset })
    if (leaving.length) setLeaving([])
  } else if (sig !== prev.sig) {
    const now = new Set(list.map(keyOf))
    const before = prev.sig === latest.current.map(keyOf).join('\n') ? latest.current : prev.list
    const at = performance.now()
    const gone = before.map((item, index) => ({ item, key: keyOf(item), index, at })).filter((e) => !now.has(e.key))
    setPrev({ sig, list, reset })
    if (gone.length) setLeaving((cur) => [...cur.filter((c) => !now.has(c.key) && !gone.some((g) => g.key === c.key)), ...gone])
  }

  // Each leaver goes LEAVE_MS after it started leaving, however often the parent re-renders meanwhile.
  useEffect(() => {
    if (leaving.length === 0) return
    const first = Math.min(...leaving.map((l) => l.at))
    const t = window.setTimeout(
      () => setLeaving((cur) => cur.filter((c) => performance.now() - c.at < LEAVE_MS - 5)),
      Math.max(0, first + LEAVE_MS - performance.now()),
    )
    return () => clearTimeout(t)
  }, [leaving])

  const shown: Shown<T>[] = list.map((item) => ({ item, key: keyOf(item), leaving: false }))
  if (reset !== prev.reset) return shown
  const present = new Set(shown.map((s) => s.key))
  for (const l of [...leaving].sort((a, b) => a.index - b.index)) {
    if (present.has(l.key)) continue
    shown.splice(Math.min(l.index, shown.length), 0, { item: l.item, key: l.key, leaving: true })
  }
  return shown
}

/**
 * Keys that joined the list since the last render it was given (none on the first render, so a page loading doesn't
 * animate everything). For a title stepping into a place another one just left, e.g. after a dismissal.
 */
export function useArrivals(keys: string[], reset = ''): Set<string> {
  const prev = useRef<Set<string> | null>(null)
  const lastReset = useRef(reset)
  const [arrived, setArrived] = useState<Set<string>>(() => new Set())
  const sig = keys.join('\n')
  useLayoutEffect(() => {
    const now = new Set(keys)
    if (lastReset.current !== reset) {
      // A new filter swaps the list outright: nothing lifts in.
      lastReset.current = reset
      setArrived(new Set())
    } else if (prev.current) {
      const fresh = keys.filter((k) => !prev.current!.has(k))
      if (fresh.length) setArrived(new Set(fresh))
    }
    prev.current = now
    // The joined keys stand in for the array, which is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, reset])
  return arrived
}
