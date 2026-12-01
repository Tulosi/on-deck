import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { UserItem } from '../types'
import { PosterCard } from './PosterCard'
import { closeGap, useArrivals, useLeaving } from '../lib/useLeaving'
import clsx from 'clsx'
import { POSTER_W } from '../lib/posterWidth'

/** Plex-style horizontal row of posters with a heading and scroll buttons. */

export function PosterRow({
  title,
  items,
  hint,
  href,
  subline,
  action,
  footer,
  inset,
}: {
  title: string
  items: UserItem[]
  hint?: string
  /** Header links here (e.g. the matching Library view). */
  href?: string
  /** Per-card line under the year. */
  subline?: (item: UserItem) => string | undefined
  /** Extra control in the header, e.g. "Clear". */
  action?: ReactNode
  /** Optional control under a card (e.g. Continue's one-tap "Watched E5"). */
  footer?: (item: UserItem) => ReactNode
  /** In half of a pair: posters stay inside the column instead of running to the page edge. */
  inset?: boolean
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const sectionEl = useRef<HTMLElement>(null)
  const lastLine = useRef(new Map<string, string | undefined>())
  const lastCount = useRef(items.length)
  const shown = useLeaving(items, (i) => i.id)
  // A poster stepping into a place one just left (dismissed, or the next that qualifies) lifts in.
  const arrived = useArrivals(items.map((i) => i.id))
  // Which ways the row can still scroll: an arrow shows only where there's more to see.
  const [can, setCan] = useState({ left: false, right: false })
  const hasRow = shown.length > 0
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const update = () => {
      const left = el.scrollLeft > 4
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4
      setCan((c) => (c.left === left && c.right === right ? c : { left, right }))
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => {
      el.removeEventListener('scroll', update)
      ro.disconnect()
    }
  }, [hasRow, shown.length])
  // Remember what each poster showed and the count, for the render where they leave.
  useEffect(() => {
    if (items.length) lastCount.current = items.length
    for (const i of items) lastLine.current.set(i.id, subline?.(i))
  })
  const emptying = hasRow && items.length === 0
  // The row folds away (.leave-y); the gap to the section beside it closes with it, rather than snapping shut when the
  // row is finally removed (which jolted everything below it up by the gap's height).
  useLayoutEffect(() => {
    if (emptying && sectionEl.current) return closeGap(sectionEl.current)
  }, [emptying])
  if (!hasRow) return null
  // A poster on its way out keeps the line and the button it last had: it's no longer in the row's own list, so asking
  // again (New for you's "Season 3 in 12 days") would swap its words for the poster's default ones mid-exit.
  const lineOf = (item: UserItem, leaving: boolean) => (leaving ? lastLine.current.get(item.id) : subline?.(item))

  const scroll = (dir: 1 | -1) => scroller.current?.scrollBy({ left: dir * scroller.current.clientWidth * 0.8, behavior: 'smooth' })

  return (
    <section ref={sectionEl} className={clsx('space-y-3', emptying && 'leave-y')}>
      <div className="flex items-end justify-between gap-4">
        <div className="flex items-baseline gap-3">
          <h2 className="text-lg font-semibold tracking-tight text-fg">
            {href ? (
              <Link to={href} className="hit hover:text-accent-ink">
                {title}
              </Link>
            ) : (
              title
            )}
          </h2>
          {/* Emptying: the count it had, rather than 0 while the row fades. */}
          <span className="font-mono text-xs text-faint">{emptying ? lastCount.current : items.length}</span>
          {hint && <span className="hidden text-xs text-faint sm:inline">{hint}</span>}
          {action}
        </div>
      </div>
      <div className="group/row relative">
        <div
          ref={scroller}
          className={clsx(
            'no-scrollbar flex snap-x gap-3 overflow-x-auto sm:gap-4 overflow-y-hidden overscroll-x-contain pb-1',
            inset
              ? '-mx-4 scroll-px-4 px-4 md:-mx-6 md:scroll-px-6 md:px-6 xl:mx-0 xl:scroll-px-0 xl:px-0'
              : '-mx-4 scroll-px-4 px-4 md:-mx-6 md:scroll-px-6 md:px-6',
          )}
        >
          {shown.map(({ item, key, leaving }) => (
            // Phones: two and a half posters across, so the next one peeks in at the edge (see POSTER_W).
            // When the whole row is going, its posters hold their places while the row fades: shrinking them one by one
            // would narrow the row first and drag the row beside it (Home's pair) along in a second, separate move.
            <div
              key={key}
              className={clsx(POSTER_W, leaving && !emptying && 'leave-x', arrived.has(key) && !leaving && 'arrive')}
              inert={leaving}
            >
              <PosterCard item={item} subline={lineOf(item, leaving)} morphKey={title} />
              {/* A leaving poster's button stays (it fades with it) but can't be pressed: the wrapper is inert. */}
              {footer?.(item)}
            </div>
          ))}
        </div>
        {(['left', 'right'] as const).map((side) => (
          <button
            key={side}
            type="button"
            onClick={() => scroll(side === 'left' ? -1 : 1)}
            aria-label={`Scroll ${title} ${side}`}
            tabIndex={can[side] ? 0 : -1}
            className={clsx(
              // Over the row's edge, beside the posters it moves; only where there's more, and only with a mouse.
              'absolute top-[calc(50%-1.5rem)] z-10 hidden size-9 place-items-center rounded-full border border-line bg-surface/90 text-fg shadow-md backdrop-blur transition-opacity pointer-fine:grid hover:border-accent',
              side === 'left' ? '-left-2' : '-right-2',
              can[side] ? 'opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100' : 'pointer-events-none opacity-0',
            )}
          >
            {side === 'left' ? <ChevronLeft className="size-4" /> : <ChevronRight className="size-4" />}
          </button>
        ))}
      </div>
    </section>
  )
}
