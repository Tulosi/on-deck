// Title page: every time through this title, newest first, with its dates, rating and note (history_entries).
// The database logs status changes; earlier times can be added by hand, and any entry changed or removed.
import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { Heart, Pencil, Plus, ThumbsDown, ThumbsUp } from 'lucide-react'
import { DOING_WORD, entryLabel, runsOf, useHistoryActions, useItemHistory, type Run } from '../lib/history'
import { toast, undoable } from '../lib/toast'
import type { HistoryEntry, UserItem } from '../types'
import { labelClass, pillButton } from './trackingParts'

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
/** <input type="date"> value for an ISO time, in local time. */
const dateValue = (iso?: string) => {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
/** Noon on that day, so time zones can't move it to the day before. */
const fromDateValue = (v: string) => new Date(`${v}T12:00:00`).toISOString()
const ordinal = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10 < 4 ? n % 10 : 0]}`

/** The rating as an icon and words; `compact` keeps just the icon on phones (the words stay for screen readers). */
export function VerdictMark({
  entry,
  className,
  compact,
}: {
  entry?: Pick<HistoryEntry, 'verdict' | 'favourite'>
  className?: string
  compact?: boolean
}) {
  if (!entry) return null
  const words = (w: string) => <span className={clsx(compact && 'max-sm:sr-only')}>{w}</span>
  if (entry.favourite)
    return (
      <span className={clsx('flex items-center gap-1 text-accent-ink', className)}>
        <Heart className="size-3.5" aria-hidden="true" /> {words('All-time favourite')}
      </span>
    )
  if (entry.verdict === 'liked')
    return (
      <span className={clsx('flex items-center gap-1 text-good', className)}>
        <ThumbsUp className="size-3.5" aria-hidden="true" /> {words('Liked it')}
      </span>
    )
  if (entry.verdict === 'disliked')
    return (
      <span className={clsx('flex items-center gap-1 text-bad', className)}>
        <ThumbsDown className="size-3.5" aria-hidden="true" /> {words('Didn’t like it')}
      </span>
    )
  return null
}

const field =
  'h-11 rounded-lg border border-line bg-bg px-2.5 text-sm text-fg outline-none focus:border-accent focus:ring-1 focus:ring-accent sm:h-9'

/** Add an earlier time, or change one: dates and note. Ratings are given in Your take, not here. */
function RunForm({
  run,
  onSave,
  onDelete,
  onCancel,
}: {
  run?: Run
  onSave: (v: { started?: string; finished: string; note: string }) => Promise<void>
  onDelete?: () => Promise<void>
  onCancel: () => void
}) {
  const ended = run?.end?.kind === 'finished' ? run.end : undefined
  const [started, setStarted] = useState(dateValue(run?.start?.at))
  const [finished, setFinished] = useState(dateValue(ended?.at ?? run?.end?.at))
  const [note, setNote] = useState(ended?.note ?? '')
  const [busy, setBusy] = useState(false)
  const editingCurrent = run?.current
  const go = async (f: () => Promise<void>) => {
    setBusy(true)
    try {
      await f()
    } catch {
      toast({ message: 'That couldn’t be saved. Try again.' })
      setBusy(false)
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!finished && !editingCurrent) return
        void go(() =>
          onSave({ started: started ? fromDateValue(started) : undefined, finished: finished && fromDateValue(finished), note }),
        )
      }}
      onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onCancel())}
      className="space-y-3 rounded-lg border border-line bg-bg p-3"
    >
      <div className="flex flex-wrap gap-3">
        <label className="space-y-1">
          <span className={labelClass}>Started (optional)</span>
          <input
            type="date"
            name="started"
            autoFocus={matchMedia('(pointer: fine)').matches}
            value={started}
            max={finished || dateValue(new Date().toISOString())}
            onChange={(e) => setStarted(e.target.value)}
            className={clsx(field, 'block')}
          />
        </label>
        {!editingCurrent && (
          <label className="space-y-1">
            <span className={labelClass}>{run?.end?.kind === 'finished' || !run ? 'Finished' : 'Ended'}</span>
            <input
              type="date"
              required
              value={finished}
              min={started || undefined}
              max={dateValue(new Date().toISOString())}
              onChange={(e) => setFinished(e.target.value)}
              className={clsx(field, 'block')}
            />
          </label>
        )}
      </div>
      {(!run || ended) && (
        <label className="block space-y-1">
          <span className={labelClass}>Note</span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            placeholder="What stood out this time…"
            className="block w-full rounded-lg border border-line bg-bg px-2.5 py-2 text-sm text-fg outline-none focus:border-accent focus:ring-1 focus:ring-accent"
          />
        </label>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={busy}
          className="h-9 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-60"
        >
          {run ? 'Save' : 'Add'}
        </button>
        <button type="button" onClick={onCancel} className="h-9 rounded-md border border-line px-3 text-sm text-fg hover:bg-raised">
          Cancel
        </button>
        {onDelete && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void go(onDelete)}
            className="ml-auto h-9 rounded-md px-3 text-sm text-muted hover:text-bad"
          >
            Remove from history
          </button>
        )}
      </div>
    </form>
  )
}

export function HistoryCard({ item }: { item: UserItem }) {
  const { entries: all, isLoading } = useItemHistory(item.id)
  const actions = useHistoryActions(item)
  const [editing, setEditingState] = useState<number | 'new' | null>(null)
  // Removed but still undoable: hidden here until the Undo toast goes.
  const [hiddenIds, setHiddenIds] = useState<string[]>([])
  const entries = hiddenIds.length ? all.filter((e) => !hiddenIds.includes(e.id)) : all
  const type = item.title.mediaType
  const runs = runsOf(entries, item)
  const finishedCount = runs.filter((r) => r.end?.kind === 'finished').length
  // Closing a form puts focus back on what opened it (the run's pencil, or Add an earlier time).
  const returnTo = useRef<string | null>(null)
  const setEditing = (v: number | 'new' | null) => {
    if (v !== null) returnTo.current = v === 'new' ? `history-add-${item.id}` : `history-edit-${item.id}-${v}`
    setEditingState(v)
  }
  useEffect(() => {
    if (editing !== null || !returnTo.current) return
    const id = returnTo.current
    returnTo.current = null
    requestAnimationFrame(() => (document.getElementById(id) ?? document.getElementById(`history-${item.id}`))?.focus())
  }, [editing, item.id])
  if (runs.length === 0 && item.progress === 'wanted') return null

  /** "Watched", "Reading", "Rereading", "Stalled at page 180"… */
  const headline = (r: Run, i: number) => {
    if (r.current && (!r.end || r.end.kind === 'started')) {
      const again = runs.slice(i + 1).some((x) => x.end?.kind === 'finished')
      return again ? `${DOING_WORD[type]} again` : DOING_WORD[type]
    }
    return r.end ? entryLabel(r.end, type) : 'Started'
  }
  const when = (r: Run) => {
    const s = r.start?.at
    const e = r.end && r.end.kind !== 'started' ? r.end.at : undefined
    if (s && e) return day(s) === day(e) ? day(e) : `${day(s)} – ${day(e)}`
    if (e) return day(e)
    return s ? `Started ${day(s)}` : ''
  }
  /** The rating given in Your take during this time through, if any (shown, not edited, here). */
  const rated = (r: Run) => [r.end, r.start].find((e) => e && (e.verdict || e.favourite))
  // Finishes are numbered oldest first: "1st time", "2nd time".
  let n = finishedCount + 1

  const save = async (run: Run | undefined, v: { started?: string; finished?: string; note: string }) => {
    if (!run) {
      if (v.started) await actions.add({ kind: 'started', at: v.started })
      await actions.add({ kind: 'finished', at: v.finished!, note: v.note })
    } else {
      if (run.start && v.started && v.started !== run.start.at) await actions.edit(run.start, { at: v.started })
      if (!run.start && v.started) await actions.add({ kind: 'started', at: v.started })
      if (run.start && !v.started) await actions.remove(run.start)
      if (run.end && run.end.kind !== 'started')
        await actions.edit(run.end, {
          ...(v.finished && { at: v.finished }),
          ...(run.end.kind === 'finished' && { note: v.note }),
        })
    }
    setEditing(null)
  }
  // Removing asks nothing: it goes at once, with Undo while the toast shows.
  const remove = async (run: Run) => {
    const ids = [run.end?.id, run.start?.id].filter((x): x is string => !!x)
    returnTo.current = `history-${item.id}`
    setEditingState(null)
    undoable({
      message: `Removed from history: ${headline(run, runs.indexOf(run)).toLowerCase()}${when(run) ? `, ${when(run)}` : ''}`,
      key: `history-${item.id}`,
      hide: () => setHiddenIds((h) => [...h, ...ids]),
      commit: async () => {
        if (run.end) await actions.remove(run.end)
        if (run.start) await actions.remove(run.start)
        setHiddenIds((h) => h.filter((x) => !ids.includes(x)))
      },
      restore: () => setHiddenIds((h) => h.filter((x) => !ids.includes(x))),
    })
  }

  return (
    <section aria-labelledby={`history-${item.id}`} className="space-y-3 rounded-lg border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={`history-${item.id}`} tabIndex={-1} className="text-lg font-semibold tracking-tight text-fg outline-none">
          History
        </h2>
        {editing !== 'new' && (
          <button id={`history-add-${item.id}`} type="button" onClick={() => setEditing('new')} className={pillButton}>
            <Plus className="size-3.5" /> Add an earlier time
          </button>
        )}
      </div>
      {editing === 'new' && <RunForm onSave={(v) => save(undefined, v)} onCancel={() => setEditing(null)} />}
      {isLoading ? (
        <p className="text-sm text-faint">Loading…</p>
      ) : runs.length === 0 ? (
        editing !== 'new' && (
          <p className="text-sm text-muted">
            {item.progress === 'completed'
              ? 'No date for this yet. Add when you finished it and it joins your Logbook.'
              : 'Nothing yet. Starting and finishing it is logged here, and you can add times from before you used On Deck.'}
          </p>
        )
      ) : (
        <ol className="relative space-y-4 border-l border-line pl-5">
          {runs.map((r, i) => {
            const fin = r.end?.kind === 'finished'
            if (fin) n--
            return (
              <li key={(r.end ?? r.start)!.id} className="group relative">
                <span
                  aria-hidden="true"
                  className={clsx(
                    'absolute top-1.5 -left-[1.6rem] size-2.5 rounded-full border-2 border-surface',
                    r.current ? 'bg-accent-ink' : 'bg-faint',
                  )}
                />
                {editing === i ? (
                  <RunForm run={r} onSave={(v) => save(r, v)} onDelete={() => remove(r)} onCancel={() => setEditing(null)} />
                ) : (
                  <>
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                      <p className="text-sm font-medium text-fg">
                        {headline(r, i)}
                        {fin && finishedCount > 1 && (
                          <span className="ml-2 font-mono text-xs font-normal text-faint">{ordinal(n)} time</span>
                        )}
                      </p>
                      <p className="font-mono text-xs text-muted">{when(r)}</p>
                      {rated(r) && (
                        <span className="flex items-baseline gap-1.5">
                          <VerdictMark entry={rated(r)} className="text-xs" />
                          {rated(r)!.ratedAt && <span className="font-mono text-xs text-faint">rated {day(rated(r)!.ratedAt!)}</span>}
                        </span>
                      )}
                      {
                        <button
                          id={`history-edit-${item.id}-${i}`}
                          type="button"
                          onClick={() => setEditing(i)}
                          aria-label={`Edit ${headline(r, i).toLowerCase()}, ${when(r)}`}
                          title="Change the dates, rating or note"
                          className="hit ml-auto text-muted hover:text-fg"
                        >
                          <Pencil className="size-3.5" />
                        </button>
                      }
                    </div>
                    {fin && r.end?.note && <p className="mt-1 max-w-prose text-sm text-muted">“{r.end.note}”</p>}
                  </>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
