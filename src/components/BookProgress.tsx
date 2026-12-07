// Books: page tracking on the title page (Tracking card) and Home's Up next card. Off until switched on for a book:
// it's all typed by hand, so it's offered rather than asked of every book.
import { useEffect, useId, useRef, useState } from 'react'
import clsx from 'clsx'
import type { ItemPatch } from '../lib/library'
import { arrowKeys } from '../lib/arrowKeys'
import { toast } from '../lib/toast'
import { freshReading, readingOf, shortDay, type ReadingState } from '../lib/reading'
import type { UserItem } from '../types'
import { labelClass } from './trackingParts'

/** A small on / off switch with its label. */
export function Switch({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="hit flex items-center gap-2 text-xs text-muted hover:text-fg"
    >
      {label}
      <span
        aria-hidden="true"
        className={clsx(
          'relative block h-5 w-9 shrink-0 rounded-full border transition-colors',
          on ? 'border-accent bg-accent' : 'border-line bg-raised',
        )}
      >
        <span
          className={clsx(
            'absolute top-0.5 left-0.5 block size-3.5 rounded-full transition-transform duration-150 motion-reduce:transition-none',
            on ? 'translate-x-4 bg-accent-fg' : 'bg-muted',
          )}
        />
      </span>
    </button>
  )
}

/**
 * The slider and the typed field, kept in step. Changes show at once and save once the reader stops (a drag is
 * one save, not one per page).
 */
export function PageControl({
  state,
  onCommit,
  onEnter,
  autoFocus,
  delay = 600,
}: {
  state: ReadingState
  onCommit: (page: number) => void
  /** Enter in the typed field (Up next saves with it). */
  onEnter?: () => void
  autoFocus?: boolean
  /** How long after the last change it saves; 0 = every change (the caller saves later, as Up next's Save does). */
  delay?: number
}) {
  const max = state.pages ?? 100
  const [page, setPage] = useState(state.reading.page)
  const [typed, setTyped] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const id = useId()
  // A save from elsewhere (another device, the other card) moves it too, unless the reader is mid-change.
  useEffect(() => {
    if (!timer.current) setPage(state.reading.page)
  }, [state.reading.page])
  useEffect(() => () => clearTimeout(timer.current), [])

  const set = (n: number) => {
    const v = Math.max(0, Math.min(max, Math.round(n)))
    setPage(v)
    if (delay === 0) return onCommit(v)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = undefined
      if (v !== state.reading.page) onCommit(v)
    }, delay)
  }
  const shown = state.percent && state.pages ? Math.round((page / state.pages) * 100) : page
  const fromShown = (n: number) => (state.percent && state.pages ? (n / 100) * state.pages : n)
  const shownMax = state.percent ? 100 : max
  const pct = Math.round((page / max) * 100)

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <input
        type="range"
        min={0}
        max={max}
        value={page}
        onChange={(e) => set(Number(e.target.value))}
        aria-label="Reading progress"
        aria-valuetext={state.percent ? `${pct}%` : `Page ${page} of ${max}`}
        className="page-range min-w-40 flex-1 touch-pan-y"
        style={{ ['--fill' as string]: `${pct}%` }}
      />
      <label
        htmlFor={id}
        className="flex h-9 flex-none items-center gap-1.5 rounded-lg border border-line bg-bg px-3 font-mono text-sm text-fg focus-within:border-accent focus-within:ring-1 focus-within:ring-accent"
      >
        {!state.percent && <span className="text-muted">p.</span>}
        <input
          id={id}
          name="page"
          autoComplete="off"
          autoFocus={autoFocus}
          value={typed ?? String(shown)}
          onChange={(e) => {
            const raw = e.target.value.replace(/[^\d]/g, '')
            // A number past the end is a typo, not "the last page": that keystroke is ignored.
            if (raw !== '' && Number(raw) > shownMax) return
            const n = raw === '' ? null : Number(raw)
            setTyped(n === null ? '' : String(n))
            if (n !== null) set(fromShown(n))
          }}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={() => setTyped(null)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            if (onEnter) onEnter()
            else (e.target as HTMLInputElement).blur()
          }}
          inputMode="numeric"
          aria-label={state.percent ? 'Percent read' : 'Page number'}
          className={clsx('field-bare bg-transparent text-right outline-none', state.percent ? 'w-8' : 'w-10')}
        />
        <span className="text-muted">{state.percent ? '%' : `/ ${max}`}</span>
      </label>
    </div>
  )
}

/** An item's status dates, as Undo needs them. */
const datesOf = (i: UserItem) => ({ startedAt: i.startedAt ?? null, completedAt: i.completedAt ?? null, stalledAt: i.stalledAt ?? null })

/** Finish a book at its last page, with Undo (title page and Up next). */
export function markRead(item: UserItem, save: (patch: ItemPatch) => Promise<unknown>) {
  const before: ItemPatch = { progress: item.progress, dates: datesOf(item) }
  void save({ progress: 'completed' }).then((ok) => {
    if (ok !== false)
      toast({ message: `Marked “${item.title.title}” as read`, key: item.id, action: { label: 'Undo', onClick: () => void save(before) } })
  })
}

const UNITS = ['pages', 'percent'] as const

/**
 * Tracking card, books: the switch, and once it's on, where you are and what's left. The heading row is the same
 * element on and off, so the switch keeps keyboard focus when it's pressed. Hidden once the book is read (Start
 * again brings it back).
 */
export function ReadingSection({ item, save }: { item: UserItem; save: (patch: ItemPatch) => Promise<unknown> }) {
  if (item.title.mediaType !== 'book' || item.progress === 'wanted' || item.progress === 'dropped' || item.progress === 'completed')
    return null
  const state = readingOf(item)
  const commit = (page: number) => void save({ reading: { ...state!.reading, page, at: new Date().toISOString() } })
  const done = state?.left === 0
  const unit = state?.reading.unit ?? 'pages'
  const setUnit = (u: (typeof UNITS)[number]) => void save({ reading: { ...state!.reading, unit: u } })
  // Pace is in pages (or % with no page count); shown as % when the reader chose %.
  const pace = state?.pace && (state.percent && state.pages ? (state.pace / state.pages) * 100 : state.pace)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className={labelClass}>Progress</p>
        <div className="flex items-center gap-4">
          {state?.pages && (
            <div
              role="radiogroup"
              aria-label="Show as"
              onKeyDown={(e) => arrowKeys(e, UNITS, unit, setUnit)}
              className="flex rounded-md border border-line p-0.5 text-xs"
            >
              {UNITS.map((u) => (
                <button
                  key={u}
                  type="button"
                  role="radio"
                  aria-checked={unit === u}
                  tabIndex={unit === u ? 0 : -1}
                  onClick={() => setUnit(u)}
                  className={clsx('min-h-6 rounded px-2.5 py-0.5', unit === u ? 'bg-raised text-fg' : 'text-muted hover:text-fg')}
                >
                  {u === 'pages' ? 'Pages' : '%'}
                </button>
              ))}
            </div>
          )}
          <Switch
            label="Track pages"
            on={!!state}
            onChange={(on) =>
              // Turning it on isn't reading anything yet: no "Updated" date until a page is set.
              void save({
                reading: on ? { ...freshReading(), at: undefined, ...item.reading, on: true } : { ...state!.reading, on: false },
              })
            }
          />
        </div>
      </div>
      {!state && <p className="text-sm text-muted">Log your page as you read to see what’s left and when you’ll be done.</p>}
      {state && (
        <>
          <PageControl state={state} onCommit={commit} />
          {state.reading.page === 0 && !state.reading.at ? (
            <p className="text-sm text-muted">Drag to where you are, or type the page.</p>
          ) : done ? (
            <p className="flex flex-wrap items-center gap-2 rounded-md border border-accent/60 bg-accent/10 px-3 py-2 text-sm text-fg">
              That’s the last page.
              <button type="button" onClick={() => markRead(item, save)} className="hit font-medium text-accent-ink hover:underline">
                Mark as read
              </button>
            </p>
          ) : (
            <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              <div>
                <dt className="text-xs text-muted">Left in book</dt>
                <dd className="font-mono text-fg">
                  {state.pages && !state.percent ? (
                    <>
                      {state.left} {state.left === 1 ? 'page' : 'pages'} <span className="text-muted">({100 - state.pct}%)</span>
                    </>
                  ) : (
                    `${100 - state.pct}%`
                  )}
                </dd>
              </div>
              {state.doneAround && (
                <div>
                  <dt className="text-xs text-muted">Done around</dt>
                  <dd className="text-fg">{shortDay(state.doneAround)}</dd>
                </div>
              )}
            </dl>
          )}
          {state.reading.at && (
            <p className="text-xs text-faint">
              Updated {shortDay(new Date(state.reading.at))}.
              {pace &&
                ` Since you started, about ${Math.max(1, Math.round(pace))}${state.percent ? '%' : ' pages'} a day${state.doneAround ? ', which sets the date above' : ''}.`}
            </p>
          )}
        </>
      )}
    </div>
  )
}
