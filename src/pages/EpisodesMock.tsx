// DEV-ONLY MOCKUP (/mock-episodes, not in production builds): the Tracking card's season list with an episode
// breakdown. Click a season's name to unfold its episodes; click an episode to mark just that one watched or not.
// Only what needs doing gets a status (Missing, Requested); the rest show their air date. Made-up show and episodes,
// local state only, nothing is saved. Reviewed in docs/UX-REVIEW-EPISODES.md.
import { useState } from 'react'
import { Check, ChevronRight } from 'lucide-react'
import clsx from 'clsx'
import { undoable } from '../lib/toast'

/** On your server, aired but not on it, asked for through Seerr, or not out yet. */
type Avail = 'available' | 'missing' | 'requested' | 'unaired'
type Ep = { n: number; name: string; aired: string | null; avail: Avail }
type Season = { n: number; eps: Ep[] }
type Server = 'Plex' | 'Jellyfin' | null

const S1: [string, string, Avail][] = [
  ['The Long Way Down', 'Aug 14, 2024', 'available'],
  ['Low Tide', 'Aug 14, 2024', 'available'],
  ['Harbour Lights', 'Aug 21, 2024', 'available'],
  ['A Room Above the Bait Shop', 'Aug 28, 2024', 'missing'],
  ['Weather Permitting', 'Sep 4, 2024', 'available'],
  ['The Inspector Calls', 'Sep 11, 2024', 'available'],
  ['Saltwater', 'Sep 18, 2024', 'available'],
  ['Nobody Swims Here', 'Sep 25, 2024', 'requested'],
  ['The Good Kind of Trouble', 'Oct 2, 2024', 'available'],
  ['Banana', 'Oct 9, 2024', 'available'],
]
const SEASONS: Season[] = [
  { n: 1, eps: S1.map(([name, aired, avail], i) => ({ n: i + 1, name, aired, avail })) },
  {
    n: 2,
    eps: [
      { n: 1, name: 'Back in the Keys', aired: 'Dec 1, 2026', avail: 'missing' },
      { n: 2, name: 'Second Helpings', aired: 'Dec 8, 2026', avail: 'unaired' },
      { n: 3, name: 'Episode 3', aired: 'Dec 15, 2026', avail: 'unaired' },
      { n: 4, name: 'Episode 4', aired: null, avail: 'unaired' },
    ],
  },
]

const key = (s: number, e: number) => `${s}x${e}`
const code = (s: number, e: number) => `S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}`
const shortDate = (d: string | null) => (d ? d.replace(/, \d{4}$/, '') : 'TBA')

export default function EpisodesMock() {
  // Everything aired in Season 1 watched except E07 (a gap: ticking marks just that one episode).
  const [watched, setWatched] = useState(() => new Set(SEASONS[0].eps.filter((e) => e.n !== 7).map((e) => key(1, e.n))))
  const [open, setOpen] = useState<Set<number>>(() => new Set([1]))
  const [server, setServer] = useState<Server>('Plex')
  const [requested, setRequested] = useState<Set<string>>(() => new Set())

  const toggle = (s: number, e: number) => {
    const next = new Set(watched)
    const k = key(s, e)
    if (next.has(k)) next.delete(k)
    else next.add(k)
    setWatched(next)
  }
  // A whole season at once can undo a lot of ticks: it gets the app's usual undo toast.
  const setSeason = (s: Season, on: boolean) => {
    const before = watched
    const next = new Set(watched)
    for (const e of s.eps) if (e.avail !== 'unaired') on ? next.add(key(s.n, e.n)) : next.delete(key(s.n, e.n))
    undoable({
      message: `Season ${s.n} marked ${on ? 'watched' : 'unwatched'}`,
      hide: () => setWatched(next),
      commit: async () => {},
      restore: () => setWatched(before),
    })
  }
  const flip = (n: number) => {
    const next = new Set(open)
    if (next.has(n)) next.delete(n)
    else next.add(n)
    setOpen(next)
  }
  const availOf = (s: number, e: Ep): Avail => (e.avail === 'missing' && requested.has(key(s, e.n)) ? 'requested' : e.avail)

  // Next up: the first aired episode not ticked.
  let nextUp: { s: number; e: Ep } | null = null
  for (const s of SEASONS)
    for (const e of s.eps) if (!nextUp && e.avail !== 'unaired' && !watched.has(key(s.n, e.n))) nextUp = { s: s.n, e }
  const airedAll = SEASONS.flatMap((s) => s.eps.filter((e) => e.avail !== 'unaired').map((e) => key(s.n, e.n)))
  const watchedAll = airedAll.filter((k) => watched.has(k)).length
  const nextAvail = nextUp && server ? availOf(nextUp.s, nextUp.e) : null

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-2">
        <h1 className="text-xl font-semibold tracking-tight text-fg">Episode breakdown (mockup)</h1>
        <p className="text-sm text-muted">
          Click a season’s name to unfold its episodes. Click an episode to mark just that one. Made-up episodes; nothing is saved.
        </p>
        <div role="radiogroup" aria-label="Media server" className="flex items-center gap-1 text-xs">
          <span className="mr-1 text-muted">Media server:</span>
          {(['Plex', 'Jellyfin', null] as Server[]).map((v) => (
            <button
              key={v ?? 'none'}
              type="button"
              role="radio"
              aria-checked={server === v}
              onClick={() => setServer(v)}
              className={clsx('hit rounded px-2 py-1', server === v ? 'bg-raised text-fg' : 'text-muted hover:text-fg')}
            >
              {v ?? 'None'}
            </button>
          ))}
        </div>
      </div>

      <section className="space-y-5 rounded-xl border border-line bg-surface p-5 sm:p-6">
        <h2 className="text-lg font-semibold tracking-tight text-fg">Tracking</h2>

        <div>
          <div className="flex items-baseline justify-between">
            <p className="text-sm text-muted">Next up</p>
            {/* Only when it isn't simply there to watch. */}
            {nextAvail === 'missing' && <p className="text-sm text-warn">Not on {server}</p>}
            {nextAvail === 'requested' && <p className="text-sm text-muted">Requested</p>}
          </div>
          <p className="font-mono text-4xl font-semibold tracking-tight text-fg">{nextUp ? code(nextUp.s, nextUp.e.n) : 'Caught up'}</p>
          {nextUp && <p className="mt-0.5 text-sm text-muted">{nextUp.e.name}</p>}
        </div>

        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted">Progress</p>
          <div className="flex items-center gap-3">
            <div className="h-1.5 w-28 overflow-hidden rounded-full bg-raised">
              <div className="bar-fill h-full bg-accent" style={{ width: `${(watchedAll / airedAll.length) * 100}%` }} />
            </div>
            <span className="font-mono text-sm text-muted">
              {watchedAll} / {airedAll.length}
            </span>
          </div>
        </div>

        <ul aria-label="Seasons" className="divide-y divide-line border-y border-line">
          {SEASONS.map((s) => {
            const aired = s.eps.filter((e) => e.avail !== 'unaired')
            const upcoming = s.eps.filter((e) => e.avail === 'unaired')
            const w = aired.filter((e) => watched.has(key(s.n, e.n))).length
            const done = aired.length > 0 && w >= aired.length
            const missing = server ? aired.filter((e) => availOf(s.n, e) === 'missing').length : 0
            const isOpen = open.has(s.n)
            const listId = `season-${s.n}-episodes`
            // Upcoming: the next one gets a row; any after it are one line.
            const rows = [...aired, ...upcoming.slice(0, 1)]
            const later = upcoming.slice(1)
            return (
              <li key={s.n}>
                <div className="flex items-center gap-3 py-2">
                  {/* The season's name is the switch: it unfolds the episodes beneath. */}
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={listId}
                    onClick={() => flip(s.n)}
                    className="hit -ml-1 flex w-24 shrink-0 items-center gap-1 rounded text-left text-sm text-fg hover:text-accent-ink"
                  >
                    <ChevronRight
                      className={clsx(
                        'size-3.5 shrink-0 text-muted transition-transform duration-200 motion-reduce:transition-none',
                        isOpen && 'rotate-90',
                      )}
                    />
                    Season {s.n}
                  </button>
                  <div className="h-1 flex-1 overflow-hidden rounded-full bg-raised">
                    <div
                      className={clsx('bar-fill h-full', done ? 'bg-good' : 'bg-accent-ink')}
                      style={{ width: `${aired.length ? (w / aired.length) * 100 : 0}%` }}
                    />
                  </div>
                  {/* Folded, a season with gaps on the server says so; open, the rows say it themselves. */}
                  {missing > 0 && !isOpen && <span className="shrink-0 text-xs text-warn">{missing} missing</span>}
                  <span className="w-10 shrink-0 text-right text-xs text-muted tabular-nums">
                    {w}/{aired.length}
                  </span>
                </div>

                {/* Unfolds smoothly (height to auto: interpolate-size is on in index.css); instantly with reduced motion. */}
                <div
                  id={listId}
                  hidden={!isOpen}
                  className="overflow-clip transition-[height,opacity,display] duration-200 ease-out [transition-behavior:allow-discrete] starting:h-0 starting:opacity-0 motion-reduce:transition-none [&[hidden]]:block [&[hidden]]:h-0 [&[hidden]]:opacity-0"
                >
                  <ol className="pb-2">
                    {rows.map((e) => {
                      const k = key(s.n, e.n)
                      const on = watched.has(k)
                      const out = e.avail !== 'unaired'
                      const avail = server ? availOf(s.n, e) : out ? 'available' : 'unaired'
                      const isNext = nextUp?.s === s.n && nextUp.e.n === e.n
                      const label = (
                        <>
                          {/* Ticks sit under the season's chevron. Watched: just the check. Unwatched: a faint ring. */}
                          <span
                            aria-hidden="true"
                            className={clsx(
                              'grid size-4 shrink-0 place-items-center rounded-full border transition-[border-color,color]',
                              !out
                                ? 'border-transparent text-transparent'
                                : on
                                  ? 'border-transparent text-good/80'
                                  : isNext
                                    ? 'border-accent-ink/70 text-transparent group-hover:text-muted/60'
                                    : 'border-faint/70 text-transparent group-hover:border-muted group-hover:text-muted/60',
                            )}
                          >
                            <Check className="size-3" strokeWidth={2.5} />
                          </span>
                          <span className="w-5 shrink-0 text-xs text-faint tabular-nums">{String(e.n).padStart(2, '0')}</span>
                          <span
                            title={e.name}
                            className={clsx('min-w-0 flex-1 truncate text-sm', !out ? 'text-faint' : on ? 'text-muted' : 'text-fg')}
                          >
                            {e.name}
                          </span>
                        </>
                      )
                      return (
                        <li key={e.n} className="flex min-h-10 items-center gap-3 sm:min-h-8">
                          {out ? (
                            // The tick, number and name are one target: click anywhere on them to mark just this episode.
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={on}
                              aria-label={`${code(s.n, e.n)} ${e.name}${isNext ? ' (next up)' : ''}`}
                              onClick={() => toggle(s.n, e.n)}
                              className="group flex min-h-10 min-w-0 flex-1 items-center gap-2.5 rounded text-left sm:min-h-8"
                            >
                              {label}
                            </button>
                          ) : (
                            <span className="flex min-w-0 flex-1 items-center gap-2.5">{label}</span>
                          )}
                          {/* One slot on the right: what needs doing, or else the air date. */}
                          {avail === 'missing' ? (
                            <button
                              type="button"
                              onClick={() => setRequested(new Set(requested).add(k))}
                              aria-label={`${code(s.n, e.n)} isn’t on ${server}. Request it`}
                              className="hit shrink-0 text-xs text-warn hover:underline"
                            >
                              Missing · Request
                            </button>
                          ) : avail === 'requested' ? (
                            <span className="shrink-0 text-xs text-muted">Requested</span>
                          ) : (
                            <span className="shrink-0 text-xs text-faint tabular-nums">
                              {out ? shortDate(e.aired) : `Out ${shortDate(e.aired)}`}
                            </span>
                          )}
                        </li>
                      )
                    })}
                    {later.length > 0 && (
                      <li className="flex min-h-8 items-center pl-[26px] text-xs text-faint">
                        {later.length} more coming{later[0].aired ? `, next ${shortDate(later[0].aired)}` : ''}
                      </li>
                    )}
                  </ol>
                  {/* With one episode out, the episode itself is the same click. */}
                  {aired.length > 1 && (
                    <div className="pb-3 pl-[26px]">
                      <button type="button" className="hit text-xs text-muted hover:text-fg" onClick={() => setSeason(s, w < aired.length)}>
                        {w < aired.length ? `Mark all ${aired.length} watched` : 'Mark all unwatched'}
                      </button>
                    </div>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      </section>
    </div>
  )
}
