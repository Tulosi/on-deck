import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import { ArrowDown, ArrowUp, GripVertical, Minus, Plus } from 'lucide-react'
import { useNavLayout } from '../lib/navLayout'
import { toast } from '../lib/toast'
import { DEFAULT_TABS, MAX_TABS, moreFrom, navItem, tabsFrom, type NavKey } from './nav'

// 44px on phones (this page is mostly used on one), compact from sm. Unavailable arrows stay focusable
// (aria-disabled), so moving a row to the end of its list doesn't drop keyboard focus.
const iconBtn =
  'grid size-11 shrink-0 place-items-center rounded-md text-muted transition-[color,background-color,transform] duration-150 ease-out hover:bg-raised hover:text-fg active:scale-[0.97] aria-disabled:opacity-30 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted aria-disabled:active:scale-100 sm:size-8'
const slot = 'grid size-11 shrink-0 place-items-center sm:size-8'
const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)'
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * The bar and More are one list with a divider in it (as Android's Quick Settings editor does): whatever is above the
 * line is in the bar, the rest is under More. Drag or move a page across the line and everything shuffles along: a
 * full bar's last page drops to the top of More.
 */
const LINE = '|'
type Entry = NavKey | typeof LINE

/**
 * Puts a changed list right: the bar keeps at least one page (null = not allowed) and at most MAX_TABS (the extra
 * ones, other than `held`, drop to the top of More).
 */
function settle(list: Entry[], held: Entry | null): Entry[] | null {
  const next = [...list]
  let line = next.indexOf(LINE)
  if (line === 0) return null
  while (line > MAX_TABS) {
    const spill = next[line - 1] === held ? line - 2 : line - 1
    const [k] = next.splice(spill, 1)
    line = next.indexOf(LINE)
    next.splice(line + 1, 0, k)
  }
  return next
}

const DEFAULT_ORDER: Entry[] = [...DEFAULT_TABS, LINE, ...moreFrom(DEFAULT_TABS, undefined)]

const split = (list: Entry[]) => {
  const line = list.indexOf(LINE)
  return { tabs: list.slice(0, line) as NavKey[], more: list.slice(line + 1) as NavKey[] }
}

/** What a move did, in words, for screen readers. */
function describe(before: Entry[], after: Entry[], k: NavKey): string {
  const { tabs, more } = split(after)
  const was = split(before).tabs
  const label = navItem(k).label
  const where = tabs.includes(k)
    ? `${label} moved to ${tabs.indexOf(k) + 1} of ${tabs.length} in the navigation bar.`
    : `${label} moved to ${more.indexOf(k) + 1} of ${more.length} under More.`
  const spilled = was.filter((x) => x !== k && !tabs.includes(x))
  return spilled.length ? `${where} ${spilled.map((x) => navItem(x).label).join(', ')} moved to More.` : where
}

/**
 * Dragging: rows drag by their handle (mouse or touch, via pointer events). Keeps a local copy while dragging, so
 * the list moves under your finger before it's saved. The row you hold follows the pointer; the others slide out of
 * its way (and slide on ↑ / ↓ too), with nothing moving under reduced motion.
 */
function useDragList(saved: Entry[], commit: (next: Entry[], k: NavKey) => void) {
  const [order, setOrder] = useState<Entry[]>(saved)
  const [dragging, setDragging] = useState<NavKey | null>(null)
  const rows = useRef(new Map<Entry, HTMLLIElement>())
  // Pointer positions in page coordinates (clientY + scrollY), so the held row stays under the finger while the
  // page scrolls under it.
  const grab = useRef<{ y: number; top: number; pointerY: number } | null>(null)
  const savedKey = saved.join()
  useEffect(() => {
    if (!dragging) setOrder(saved)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey, dragging])

  // The held row sits where the pointer is, whatever its slot in the list (offsetTop ignores the transform).
  const place = () => {
    const el = dragging && rows.current.get(dragging)
    const g = grab.current
    if (el && g) el.style.transform = `translateY(${g.top + g.pointerY - g.y - el.offsetTop}px)`
  }

  // Rows that changed place slide there from where they were; the held one is placed under the pointer instead.
  const tops = useRef(new Map<Entry, number>())
  const orderKey = order.join()
  useLayoutEffect(() => {
    const motion = !reduced()
    for (const [k, el] of rows.current) {
      const was = tops.current.get(k)
      const dy = was === undefined ? 0 : was - el.offsetTop
      if (k !== dragging && motion && Math.abs(dy) > 1)
        el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 200, easing: EASE })
    }
    tops.current = new Map([...rows.current].map(([k, el]) => [k, el.offsetTop]))
    place()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderKey])

  const onMove = (clientY: number) => {
    if (!dragging || !grab.current) return
    grab.current.pointerY = clientY + scrollY
    place()
    const y = clientY
    // Go straight to the slot under the pointer: after every other row (the line counts as one) whose middle is
    // above it. A quick drag can cross several rows between two pointer events.
    // Layout positions (offsetTop), not on-screen ones, so rows still sliding out of the way don't count twice.
    const others = order.filter((k) => k !== dragging)
    const at = others.filter((k) => {
      const el = rows.current.get(k)
      const top = (el?.offsetParent as HTMLElement | null)?.getBoundingClientRect().top
      return !!el && top !== undefined && top + el.offsetTop + el.offsetHeight / 2 < y
    }).length
    const moved = [...others]
    moved.splice(at, 0, dragging)
    if (moved.join() === order.join()) return
    const next = settle(moved, dragging)
    if (next) setOrder(next)
  }

  // Let go: the row settles into its slot, and the order is saved (and said) only if it changed.
  const drop = (keep: boolean) => {
    const el = dragging && rows.current.get(dragging)
    if (el) {
      if (!reduced()) {
        el.style.transition = `transform 200ms ${EASE}`
        el.addEventListener('transitionend', () => (el.style.transition = ''), { once: true })
      }
      el.style.transform = ''
    }
    const final = keep && dragging ? settle(order, null) : null
    if (final && dragging && final.join() !== savedKey) {
      setOrder(final)
      commit(final, dragging)
    } else setOrder(saved)
    grab.current = null
    setDragging(null)
  }

  // While a row is held, follow the pointer anywhere on the page (reordering moves rows in the DOM, which can end
  // pointer capture on the handle).
  const live = useRef({ onMove, drop })
  live.current = { onMove, drop }
  useEffect(() => {
    if (!dragging) return
    let clientY = (grab.current?.pointerY ?? 0) - scrollY
    const move = (e: globalThis.PointerEvent) => {
      clientY = e.clientY
      live.current.onMove(clientY)
    }
    const up = () => live.current.drop(true)
    const cancel = () => live.current.drop(false)
    // Escape puts it back where it was.
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      cancel()
    }
    // Near the top or bottom of the screen (above the phone tab bar), the page scrolls, faster the closer you get,
    // so a row can reach any spot in a list taller than the screen (the handle itself doesn't scroll the page).
    const EDGE = 72
    let frame = requestAnimationFrame(function scroll() {
      const bottom = innerHeight - (matchMedia('(max-width: 767.98px)').matches ? 80 : 0)
      const speed =
        clientY < EDGE ? -Math.ceil((EDGE - clientY) / 6) : clientY > bottom - EDGE ? Math.ceil((clientY - bottom + EDGE) / 6) : 0
      if (speed) {
        const before = scrollY
        scrollBy(0, speed)
        if (scrollY !== before) live.current.onMove(clientY)
      }
      frame = requestAnimationFrame(scroll)
    })
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', key)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', key)
    }
  }, [dragging])

  const rowRef = (k: Entry) => (el: HTMLLIElement | null) => {
    if (el) rows.current.set(k, el)
    else rows.current.delete(k)
  }
  const handle = (k: NavKey) => ({
    onPointerDown: (e: PointerEvent) => {
      const el = rows.current.get(k)
      if (!el || e.button !== 0) return
      e.preventDefault()
      grab.current = { y: e.clientY + scrollY, top: el.offsetTop, pointerY: e.clientY + scrollY }
      setDragging(k)
    },
  })
  return { order, setOrder, dragging, rowRef, handle }
}

/** One page: drag handle, icon, label, then its buttons. */
function Row({ k, inBar, drag, children }: { k: NavKey; inBar: boolean; drag: ReturnType<typeof useDragList>; children: ReactNode }) {
  const item = navItem(k)
  const Icon = item.icon
  return (
    <li
      ref={drag.rowRef(k)}
      className={clsx(
        'relative flex items-center gap-1 rounded-lg border bg-bg p-1 sm:gap-2',
        drag.dragging === k ? 'z-10 border-accent shadow-lg' : 'border-line',
      )}
    >
      {/* Keyboard and screen readers use the buttons; the handle is for pointer and touch only. */}
      <span aria-hidden="true" {...drag.handle(k)} className={clsx(slot, 'cursor-grab touch-none text-faint active:cursor-grabbing')}>
        <GripVertical className="size-4" />
      </span>
      <Icon className="size-4 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate pl-1 text-sm text-fg">
        {item.label}
        <span className="sr-only">{inBar ? ', in the bar' : ', under More'}</span>
      </span>
      {children}
    </li>
  )
}

/**
 * Settings → Navigation: which pages are phone tabs and in what order, and the order of the rest under More, as one
 * list with a line between the two.
 */
export function PhoneTabsSettings() {
  const [layout, , saveMany] = useNavLayout()
  const ids = useId()
  const box = useRef<HTMLDivElement>(null)
  // What just happened, for screen readers (moves aren't otherwise announced).
  const [said, setSaid] = useState('')
  // After + or −, focus follows the page to its new row (the list catches up a render later, so keep looking).
  const focusNext = useRef<{ key: NavKey; act: 'add' | 'remove'; tries: number } | null>(null)
  useEffect(() => {
    const f = focusNext.current
    if (!f) return
    const el = box.current?.querySelector<HTMLElement>(`[data-key="${f.key}"][data-act="${f.act}"]`)
    if (el) el.focus()
    if (el || ++f.tries > 3) focusNext.current = null
  })

  const savedTabs = tabsFrom(layout.tabs)
  const saved = settle([...savedTabs, LINE, ...moreFrom(savedTabs, layout.more)], null)!
  const commit = (next: Entry[], k: NavKey, before: Entry[]) => {
    const { tabs, more } = split(next)
    saveMany({ tabs, more })
    setSaid(describe(before, next, k))
  }
  const drag = useDragList(saved, (next, k) => commit(next, k, saved))
  const list = drag.order
  const line = list.indexOf(LINE)
  const { tabs } = split(list)

  // Any change from the buttons: put right, shown at once, saved and said.
  const apply = (moved: Entry[], k: NavKey) => {
    const next = settle(moved, k)
    const final = next && settle(next, null)
    if (!final) return
    drag.setOrder(final)
    commit(final, k, list)
  }
  const move = (k: NavKey, by: -1 | 1) => {
    const i = list.indexOf(k)
    const next = [...list]
    ;[next[i], next[i + by]] = [next[i + by], next[i]]
    apply(next, k)
  }
  const toBar = (k: NavKey) => {
    const next = list.filter((x) => x !== k)
    next.splice(next.indexOf(LINE), 0, k)
    focusNext.current = { key: k, act: 'remove', tries: 0 }
    apply(next, k)
  }
  const toMore = (k: NavKey) => {
    const next = list.filter((x) => x !== k)
    next.splice(next.indexOf(LINE) + 1, 0, k)
    focusNext.current = { key: k, act: 'add', tries: 0 }
    apply(next, k)
  }

  const full = tabs.length >= MAX_TABS
  const last = tabs[tabs.length - 1]
  const arrow = (k: NavKey, by: -1 | 1, off: boolean) => {
    const Glyph = by === -1 ? ArrowUp : ArrowDown
    return (
      <button
        type="button"
        className={iconBtn}
        aria-disabled={off || undefined}
        onClick={() => !off && move(k, by)}
        aria-label={`Move ${navItem(k).label} ${by === -1 ? 'up' : 'down'}`}
      >
        <Glyph className="size-4" aria-hidden="true" />
      </button>
    )
  }
  const isDefault = saved.join() === DEFAULT_ORDER.join()
  // Reset is one tap, so it offers Undo (putting back exactly what was saved).
  const reset = () => {
    const before = split(saved)
    saveMany({ tabs: DEFAULT_TABS, more: [] })
    setSaid('Navigation bar and More reset to the default.')
    toast({
      message: 'Navigation reset to the default.',
      key: 'nav-reset',
      action: { label: 'Undo', onClick: () => saveMany(before) },
    })
  }

  return (
    <div ref={box} className={clsx('space-y-3', drag.dragging && 'select-none')}>
      <p aria-hidden="true" className="text-xs font-medium text-muted">
        Navigation bar{' '}
        <span className="tabular-nums">
          ({tabs.length} of {MAX_TABS})
        </span>
      </p>
      <ul
        aria-label={`Navigation bar (${tabs.length} of ${MAX_TABS}) and More`}
        aria-describedby={`${ids}-help`}
        className="relative space-y-1.5"
      >
        {list.map((k, i) => {
          if (k === LINE)
            return (
              <li
                key={LINE}
                ref={drag.rowRef(LINE)}
                role="separator"
                aria-label="Under More"
                className="flex items-center gap-3 pt-3 pb-1.5"
              >
                <span aria-hidden="true" className="text-xs font-medium text-muted">
                  Under More
                </span>
                <span aria-hidden="true" className="h-px flex-1 bg-line" />
              </li>
            )
          const inBar = i < line
          return (
            <Row key={k} k={k} inBar={inBar} drag={drag}>
              {/* ↑ / ↓ move a page across the line too; the bar keeps at least one page. */}
              {arrow(k, -1, i === 0)}
              {arrow(k, 1, i === list.length - 1 || (inBar && tabs.length === 1))}
              {inBar ? (
                <button
                  type="button"
                  data-key={k}
                  data-act="remove"
                  className={clsx(iconBtn, 'hover:text-bad')}
                  aria-disabled={tabs.length <= 1 || undefined}
                  onClick={() => tabs.length > 1 && toMore(k)}
                  aria-label={`Move ${navItem(k).label} to More`}
                >
                  <Minus className="size-4" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  data-key={k}
                  data-act="add"
                  className={iconBtn}
                  onClick={() => toBar(k)}
                  aria-label={
                    full
                      ? `Add ${navItem(k).label} to the navigation bar in place of ${navItem(last).label}`
                      : `Add ${navItem(k).label} to the navigation bar`
                  }
                >
                  <Plus className="size-4" aria-hidden="true" />
                </button>
              )}
            </Row>
          )
        })}
      </ul>
      <p id={`${ids}-help`} className="text-xs text-faint">
        Drag a page across the line to add it to the bar or put it under More. A full bar’s last page moves down to make room.
      </p>

      <p role="status" className="sr-only">
        {said}
      </p>

      {!isDefault && (
        <button type="button" onClick={reset} className="hit text-xs text-muted hover:text-fg">
          Reset to default
        </button>
      )}
    </div>
  )
}
