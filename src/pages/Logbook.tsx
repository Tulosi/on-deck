// Logbook: what you finished, caught up on, stalled and dropped across the library (history_entries), newest first,
// by month. Starts aren't listed: a title page's History card has them. Stats is its second tab (?tab=stats); /stats
// redirects there.
import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import clsx from 'clsx'
import { usePageTitle } from '../lib/usePageTitle'
import { arrowKeys } from '../lib/arrowKeys'
import { useItems } from '../lib/library'
import { entryLabel, FINISHED_WORD, useHistoryLog } from '../lib/history'
import { Cover } from '../components/Cover'
import { VerdictMark } from '../components/HistoryCard'
import { Stats, useLogbookTypes } from './Stats'
import { TypesFilter } from '../components/TypeFilter'
import { type HistoryEntry, type UserItem } from '../types'

const PAGE = 150
const verdictText = (e: HistoryEntry) =>
  e.favourite ? ', all-time favourite' : e.verdict === 'liked' ? ', liked it' : e.verdict === 'disliked' ? ', didn’t like it' : ''
const ordinal = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10 < 4 ? n % 10 : 0]}`

const TABS = ['log', 'stats'] as const
const SHOW = [false, true] as const

function Tabs({ tab, onChange }: { tab: 'log' | 'stats'; onChange: (t: 'log' | 'stats') => void }) {
  return (
    <div
      role="tablist"
      aria-label="Logbook"
      onKeyDown={(e) => arrowKeys(e, TABS, tab, onChange)}
      className="flex gap-1 rounded-lg border border-line bg-bg p-1 text-sm"
    >
      {TABS.map((t) => (
        <button
          key={t}
          id={`logbook-tab-${t}`}
          type="button"
          role="tab"
          aria-selected={tab === t}
          aria-controls="logbook-panel"
          tabIndex={tab === t ? 0 : -1}
          onClick={() => onChange(t)}
          className={clsx(
            'h-9 rounded-md px-4 sm:h-8',
            tab === t ? 'bg-raised text-fg shadow-[inset_0_0_0_1px_var(--color-line)]' : 'text-muted hover:text-fg',
          )}
        >
          {t === 'log' ? 'History' : 'Stats'}
        </button>
      ))}
    </div>
  )
}

export function Logbook() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'stats' ? 'stats' : 'log'
  const setTab = (t: 'log' | 'stats') =>
    setParams(
      (p) => {
        if (t === 'stats') p.set('tab', 'stats')
        else p.delete('tab')
        return p
      },
      { replace: true },
    )
  // The tabs sit beside the heading, so they stay put when the tab below changes width (History is a narrow list,
  // Stats a wide grid).
  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-6 flex flex-wrap items-center gap-x-5 gap-y-3">
        <h1 className="text-2xl font-semibold tracking-tight text-fg">Logbook</h1>
        <Tabs tab={tab} onChange={setTab} />
      </div>
      <div id="logbook-panel" role="tabpanel" aria-labelledby={`logbook-tab-${tab}`}>
        {tab === 'stats' ? (
          <Stats embedded />
        ) : (
          <div className="max-w-3xl">
            <Timeline />
          </div>
        )}
      </div>
    </div>
  )
}

function Timeline() {
  usePageTitle('Logbook')
  const { allItems, isLoading: itemsLoading, isSample } = useItems()
  const { entries, isLoading } = useHistoryLog()
  // Home's type chips (?type=), shared with the Stats tab.
  const typeFilter = useLogbookTypes()
  const types = typeFilter.kinds
  const [finishedOnly, setFinishedOnly] = useState(false)
  const [shown, setShown] = useState(PAGE)
  const byId = useMemo(() => new Map(allItems.map((i) => [i.id, i])), [allItems])

  // "2nd time" on finishes after the first, counted per title, oldest first.
  const nth = useMemo(() => {
    const counts = new Map<string, number>()
    const out = new Map<string, number>()
    for (const e of [...entries].sort((a, b) => a.at.localeCompare(b.at))) {
      if (e.kind !== 'finished') continue
      const n = (counts.get(e.itemId) ?? 0) + 1
      counts.set(e.itemId, n)
      out.set(e.id, n)
    }
    return out
  }, [entries])

  const rows = useMemo(
    () =>
      entries
        .filter((e) => e.kind !== 'started')
        .map((e) => ({ e, item: byId.get(e.itemId) }))
        .filter((r): r is { e: HistoryEntry; item: UserItem } => !!r.item)
        .filter((r) => types.includes(r.item.title.mediaType) && (!finishedOnly || r.e.kind === 'finished')),
    [entries, byId, types, finishedOnly],
  )
  // By month, or by year when most months would hold a single row (a sparse log reads as headings otherwise).
  const byYear = useMemo(() => {
    const monthsUsed = new Set(rows.map((r) => r.e.at.slice(0, 7))).size
    return monthsUsed > 0 && rows.length / monthsUsed < 2
  }, [rows])
  const months = useMemo(() => {
    const out: { key: string; label: string; rows: typeof rows }[] = []
    for (const r of rows.slice(0, shown)) {
      const d = new Date(r.e.at)
      const key = byYear ? `${d.getFullYear()}` : `${d.getFullYear()}-${d.getMonth()}`
      const label = byYear ? String(d.getFullYear()) : d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
      if (out.at(-1)?.key !== key) out.push({ key, label, rows: [] })
      out.at(-1)!.rows.push(r)
    }
    return out
  }, [rows, shown, byYear])

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted">
        Everything you’ve finished, caught up on, stalled and dropped, newest first.
        {isSample ? (
          <span className="text-faint"> Sample library.</span>
        ) : (
          <>
            {' '}
            <Link to="/settings#connections" className="text-fg underline underline-offset-2 hover:text-accent">
              Bring in history from Letterboxd, IMDb, Goodreads or StoryGraph
            </Link>
            .
          </>
        )}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TypesFilter value={typeFilter.picked} onChange={typeFilter.set} />
        <div
          role="radiogroup"
          aria-label="Show"
          onKeyDown={(e) => arrowKeys(e, SHOW, finishedOnly, setFinishedOnly)}
          className="flex gap-1 rounded-lg border border-line p-0.5 text-xs"
        >
          {SHOW.map((v) => (
            <button
              key={String(v)}
              type="button"
              role="radio"
              aria-checked={finishedOnly === v}
              tabIndex={finishedOnly === v ? 0 : -1}
              onClick={() => setFinishedOnly(v)}
              className={clsx('hit rounded-md px-2.5 py-1', finishedOnly === v ? 'bg-raised text-fg' : 'text-muted hover:text-fg')}
            >
              {v ? 'Finished' : 'Everything'}
            </button>
          ))}
        </div>
      </div>

      {isLoading || itemsLoading ? (
        <p className="text-sm text-muted" aria-busy="true">
          Loading your logbook…
        </p>
      ) : rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-4 py-6 text-sm text-muted">
          {entries.length === 0 ? (
            <>
              Nothing logged yet. When you finish something it’s written here. Times from before you used On Deck can be added on each
              title’s page, or{' '}
              <Link to="/settings#connections" className="text-fg underline underline-offset-2 hover:text-accent">
                brought in from another tracker
              </Link>
              .
            </>
          ) : (
            'Nothing here with these filters.'
          )}
        </p>
      ) : (
        months.map((m) => (
          <section key={m.key} aria-label={m.label}>
            <h2 className="mb-2 text-sm font-semibold text-fg">{m.label}</h2>
            <ul className="divide-y divide-line border-y border-line">
              {m.rows.map(({ e, item }) => {
                const type = item.title.mediaType
                const n = nth.get(e.id) ?? 1
                const label = e.kind === 'finished' && n > 1 ? `${FINISHED_WORD[type]}, ${ordinal(n)} time` : entryLabel(e, type)
                return (
                  <li key={e.id}>
                    <Link
                      to={`/title/${item.title.id}`}
                      aria-label={`${item.title.title}: ${label}${verdictText(e)}, ${new Date(e.at).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}`}
                      className="group flex items-center gap-3 py-2"
                    >
                      {byYear ? (
                        <span aria-hidden="true" className="w-14 flex-none text-right font-mono text-sm text-muted tabular-nums">
                          {new Date(e.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                        </span>
                      ) : (
                        <span aria-hidden="true" className="w-7 flex-none text-right font-mono text-lg text-muted tabular-nums">
                          {new Date(e.at).getDate()}
                        </span>
                      )}
                      <span className="aspect-[2/3] w-8 flex-none overflow-hidden rounded border border-line bg-raised">
                        <Cover title={item.title} sizes="32px" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-fg group-hover:underline">{item.title.title}</span>
                        <span className={clsx('block text-xs', e.kind === 'finished' ? 'text-fg/80' : 'text-muted')}>{label}</span>
                      </span>
                      {(e.verdict || e.favourite) && <VerdictMark entry={e} compact className="text-xs [&>svg]:size-4" />}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </section>
        ))
      )}
      {rows.length > shown && (
        <button
          type="button"
          onClick={() => setShown((s) => s + PAGE)}
          className="h-10 rounded-md border border-line px-4 text-sm text-fg hover:border-accent"
        >
          Show older
        </button>
      )}
    </div>
  )
}
