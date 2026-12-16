// The Sort and Group controls of the Library toolbar: the Sort button (phones), the Sort and Group selects, the
// reverse buttons and the pieces they share with the Filters panel.
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import clsx from 'clsx'
import { ArrowDownUp, Check, ChevronDown, X } from 'lucide-react'
import {
  DEFAULT_SORT,
  LABELS,
  type Filters,
  type GroupKey,
  type SortKey,
  sortLabel,
  anyReversed,
  withGroup,
  sortAppliesTo,
} from '../lib/filters'

/** Flips the sort's order or the groups' order. Lit while reversed; off until there's a group to flip. */
function ReverseButton({
  on,
  label,
  onClick,
  disabled,
  className,
}: {
  on: boolean
  label: string
  onClick: () => void
  disabled?: boolean
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={on}
      title={disabled ? `${label} (pick a group first)` : on ? `${label} (on)` : label}
      className={clsx(
        'grid size-11 shrink-0 place-items-center rounded-md border transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:size-7',
        on ? 'border-accent bg-accent/10 text-accent-ink' : 'border-line bg-surface text-muted hover:text-fg',
        className,
      )}
    >
      <ArrowDownUp className="size-3.5" aria-hidden="true" />
    </button>
  )
}

/** Sorts that mean something here: Price and Length for games, Progress for shows (each also under All). */
/** The select's value while no sort is on (its closed face reads "Sort"). */
const OFF = '__off'
const sortOptions = (f: Filters) => LABELS.options.SORTS.filter((s) => f.sort === s || !f.type || sortAppliesTo(f.type, s))
/** Why a sort doesn't apply to the types showing, or null when it does. Under All it still shows, greyed, with the reason. */
const sortNote = (f: Filters, s: SortKey) =>
  f.type ? null : ['price', 'discount', 'length'].includes(s) ? 'Games only' : s === 'progress' ? 'TV only' : null
/** Grouping by type only means something across types (Library), not inside Movies, TV and so on. */
const groupOptions = (f: Filters) => LABELS.options.GROUPS.filter((g) => g !== 'type' || !f.type)

/** Closes a popover on a tap outside `wrap` or Escape. */
export function useDismiss(open: boolean, close: () => void, wrap: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, close, wrap])
}

/**
 * A compact dropdown sized to the words showing: 10px before the label, 6px between it and the chevron, 10px after.
 * (The native arrow can't be placed, so it's drawn here.) A hidden copy of the label sets the width.
 */
function SelectBox({ face, className, children, ...rest }: { face: string } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative inline-grid h-11 shrink-0 items-stretch sm:h-7">
      <span aria-hidden="true" className="invisible col-start-1 row-start-1 pr-8 pl-2.5 text-xs whitespace-nowrap">
        {face}
      </span>
      <select
        {...rest}
        className={clsx(
          'absolute inset-0 h-full w-full cursor-pointer font-[inherit] tracking-[inherit] appearance-none rounded-md border border-line bg-surface pr-[1.875rem] pl-2.5 text-xs text-fg outline-none focus:border-accent',
          className,
        )}
      >
        {children}
      </select>
      <ChevronDown aria-hidden="true" className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-muted" />
    </div>
  )
}

/** On / off switch on a row of its own ("Reverse order"). */
function SwitchRow({ label, on, onChange, disabled }: { label: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className="flex h-11 w-full items-center justify-between text-sm text-fg disabled:text-faint"
    >
      <span className="flex items-center gap-2">
        <ArrowDownUp className="size-3.5 text-muted" aria-hidden="true" />
        {label}
      </span>
      <span
        aria-hidden="true"
        className={clsx(
          'relative block h-5 w-9 shrink-0 rounded-full border transition-colors',
          on ? 'border-accent bg-accent' : 'border-line bg-raised',
        )}
      >
        <span
          className={clsx(
            'absolute top-0.5 left-0.5 block size-3.5 rounded-full transition-transform duration-150',
            on ? 'translate-x-4 bg-accent-fg' : 'bg-muted',
          )}
        />
      </span>
    </button>
  )
}

/** One choice of a single-choice list, styled like the Filters panel's options. */
function Choice({ on, label, onClick, note }: { on: boolean; label: string; onClick: () => void; note?: string | null }) {
  // A note means the choice doesn't apply here (e.g. "Games only"): shown, but not selectable unless it is already on.
  const off = !!note && !on
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      aria-disabled={off}
      onClick={off ? undefined : onClick}
      className={clsx(
        'flex h-11 items-center gap-1 rounded-md border px-3 text-xs transition-colors sm:h-9',
        on ? 'border-accent bg-accent/15 text-fg' : 'border-line text-muted hover:border-faint hover:text-fg',
        off && 'cursor-not-allowed hover:border-line hover:text-muted',
      )}
    >
      {on && <Check className="size-3" aria-hidden="true" />}
      {/* The chip dims, but the reason stays readable. */}
      <span className={clsx(off && 'opacity-60')}>{label}</span>
      {note && <span className="text-muted">· {note}</span>}
    </button>
  )
}

/**
 * Phones: one Sort button in the toolbar for sorting and grouping (the row has no room for both dropdowns). Opens a
 * panel like Filters: the sort, a Reverse switch, then the grouping and its own Reverse. Lit while anything differs
 * from the default (Recently added, not reversed, no groups).
 */
export function SortButton({ f, set }: { f: Filters; set: (next: Filters) => void }) {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(open, close, wrap)
  const changed = f.sort !== DEFAULT_SORT || anyReversed(f) || f.group !== 'none'
  const named = f.sort !== DEFAULT_SORT
  return (
    <div ref={wrap} className="relative min-w-0 sm:hidden">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        // On the narrowest phones the sort's name has no room and the button is just the icon (lit while a sort or group
        // is on), so the full name stays reachable here, and to screen readers through the hidden label.
        title={named ? `Sorted by ${sortLabel(f.sort, f.types)}` : 'Group and sort'}
        onClick={() => setOpen((o) => !o)}
        className={clsx(
          'hit flex h-9 max-w-full min-w-0 items-center gap-1.5 rounded-lg border px-3 text-xs transition-colors',
          named && 'max-[379px]:px-2.5',
          open || changed ? 'border-accent text-fg' : 'border-line text-muted hover:text-fg',
        )}
      >
        <ArrowDownUp className="size-3.5 shrink-0" aria-hidden="true" />
        {/* Names the sort when it isn't the default, so you can see what the list follows. */}
        <span className={clsx('max-w-[7.5rem] min-w-0 truncate', named && 'max-[379px]:sr-only')}>
          {named ? sortLabel(f.sort, f.types) : 'Sort'}
        </span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Group and sort"
          className="vt-chrome-filters pop-in origin-top fixed inset-x-3 top-28 z-40 max-h-[70vh] overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface p-4 shadow-2xl shadow-black/40"
        >
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm font-semibold text-fg">Group and sort</p>
            <button type="button" aria-label="Close" onClick={close} className="hit text-muted hover:text-fg">
              <X className="size-4" />
            </button>
          </div>
          <div>
            <p id="group-by" className="mb-1.5 text-xs font-medium text-muted">
              Group by
            </p>
            <div role="radiogroup" aria-labelledby="group-by" className="flex flex-wrap gap-1.5">
              {groupOptions(f).map((g) => (
                <Choice key={g} on={f.group === g} label={LABELS.group[g]} onClick={() => set(withGroup(f, g))} />
              ))}
            </div>
            <SwitchRow
              label="Reverse groups"
              on={f.group !== 'none' && f.groupRev}
              disabled={f.group === 'none'}
              onChange={() => set({ ...f, groupRev: !f.groupRev })}
            />
          </div>
          <div className="mt-2 border-t border-line pt-4">
            <p id="sort-by" className="mb-1.5 text-xs font-medium text-muted">
              Sort by
            </p>
            <div role="radiogroup" aria-labelledby="sort-by" className="flex flex-wrap gap-1.5">
              <Choice on={f.sort === 'off'} label="Default" note={null} onClick={() => set({ ...f, sort: 'off' })} />
              {sortOptions(f).map((o) => (
                <Choice
                  key={o}
                  on={f.sort === o}
                  label={sortLabel(o, f.types)}
                  note={sortNote(f, o)}
                  onClick={() => set({ ...f, sort: o })}
                />
              ))}
            </div>
            <SwitchRow label="Reverse order" on={f.sortRev} onChange={() => set({ ...f, sortRev: !f.sortRev })} />
          </div>
        </div>
      )}
    </div>
  )
}

export function ArrangeSelects({ f, set, stacked }: { f: Filters; set: (next: Filters) => void; stacked?: boolean }) {
  return (
    <div className={stacked ? 'flex flex-wrap items-center gap-2' : 'hidden items-center gap-1.5 sm:flex'}>
      {/* Each dropdown keeps its reverse button beside it, so they wrap as pairs on phones. Group comes first, since it sets the sections the sort then orders inside. Sort is in the toolbar
          from small tablets up; Group only from wide screens up (below that it's in the Filters panel). */}
      <div className={clsx('shrink-0 items-center gap-1', stacked ? 'flex' : 'hidden lg:flex')}>
        <SelectBox
          aria-label="Group by"
          face={stacked ? 'Group: Release year' : f.group === 'none' ? 'Group' : `Group: ${LABELS.group[f.group]}`}
          value={f.group === 'none' ? OFF : f.group}
          onChange={(e) => set(withGroup(f, e.target.value === OFF ? 'none' : (e.target.value as GroupKey)))}
        >
          {/* Like Sort: while off it reads just "Group"; "Group: Default" in the list goes back to it. */}
          <option value={OFF} hidden>
            Group
          </option>
          {groupOptions(f).map((g) => (
            <option key={g} value={g}>
              {`Group: ${LABELS.group[g]}`}
            </option>
          ))}
        </SelectBox>
        <ReverseButton
          on={f.group !== 'none' && f.groupRev}
          label="Reverse group order"
          disabled={f.group === 'none'}
          onClick={() => set({ ...f, groupRev: !f.groupRev })}
        />
      </div>
      <div className={clsx('shrink-0 items-center gap-1', stacked ? 'flex sm:hidden' : 'flex')}>
        {/* Off reads just "Sort" (nothing picked); "Sort: Default" in the list goes back to it. */}
        <SelectBox
          aria-label="Sort by"
          face={
            stacked
              ? 'Sort: Discount % (Games only)'
              : f.sort === 'off'
                ? 'Sort'
                : `Sort: ${sortLabel(f.sort, f.types)}${sortNote(f, f.sort) ? ` (${sortNote(f, f.sort)})` : ''}`
          }
          value={f.sort === 'off' ? OFF : f.sort}
          onChange={(e) => set({ ...f, sort: e.target.value === OFF || e.target.value === 'off' ? 'off' : (e.target.value as SortKey) })}
        >
          <option value={OFF} hidden>
            Sort
          </option>
          <option value="off">Sort: Default</option>
          {sortOptions(f).map((s) => (
            <option key={s} value={s} disabled={!!sortNote(f, s) && f.sort !== s}>
              Sort: {sortLabel(s, f.types)}
              {sortNote(f, s) ? ` (${sortNote(f, s)})` : ''}
            </option>
          ))}
        </SelectBox>
        <ReverseButton on={f.sortRev} label="Reverse sort order" onClick={() => set({ ...f, sortRev: !f.sortRev })} />
      </div>
    </div>
  )
}
