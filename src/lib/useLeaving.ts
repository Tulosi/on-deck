import { useEffect, useLayoutEffect, useRef, useState } from 'react'

/** How long a removed entry stays to animate out (matches `.leave-x` / `.leave-y` in index.css). */
export const LEAVE_MS = 240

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
export function useLeaving<T>(list: T[], keyOf: (item: T) => string): Shown<T>[] {
  const sig = list.map(keyOf).join('\n')
  const [prev, setPrev] = useState({ sig, list })
  const [leaving, setLeaving] = useState<{ item: T; key: string; index: number; at: number }[]>([])
  // The latest items, so a leaver shows as it last was (not as it was when the keys last changed).
  const latest = useRef(list)
  useLayoutEffect(() => {
    latest.current = list
  })

  if (sig !== prev.sig) {
    const now = new Set(list.map(keyOf))
    const before = prev.sig === latest.current.map(keyOf).join('\n') ? latest.current : prev.list
    const at = performance.now()
    const gone = before.map((item, index) => ({ item, key: keyOf(item), index, at })).filter((e) => !now.has(e.key))
    setPrev({ sig, list })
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
export function useArrivals(keys: string[]): Set<string> {
  const prev = useRef<Set<string> | null>(null)
  const [arrived, setArrived] = useState<Set<string>>(() => new Set())
  const sig = keys.join('\n')
  useLayoutEffect(() => {
    const now = new Set(keys)
    if (prev.current) {
      const fresh = keys.filter((k) => !prev.current!.has(k))
      if (fresh.length) setArrived(new Set(fresh))
    }
    prev.current = now
    // The joined keys stand in for the array, which is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig])
  return arrived
}
