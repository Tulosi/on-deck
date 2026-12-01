// Title page, TV: one row per season (watched of aired), each unfolding to its episodes. Click an episode to mark
// just that one watched or not; rows show the episode's air date, or what needs doing when it isn't on your server.
// Reviewed as a mockup first (docs/UX-REVIEW-EPISODES.md).
import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { Check, ChevronRight, X } from 'lucide-react'
import { friendlyError, useRequestOnSeerr, useSeerrStatus, type PlexWatch } from '../lib/integrations'
import type { ItemPatch } from '../lib/library'
import { useSeasonEpisodes } from '../lib/episodes'
import { nextEpisode } from '../lib/home'
import { episodeCode } from '../lib/release'
import { airedCounter, airingDates, episodeWatched, overrideOf, tickEpisodePatch, watchedIn, type SeasonMeta } from '../lib/seasons'
import { toast } from '../lib/toast'
import type { UserItem } from '../types'

type Save = (patch: ItemPatch, onSaved?: () => void) => Promise<unknown>
type Avail = 'available' | 'missing' | 'requested'

const shortDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })

export function SeasonList({
  item,
  seasons,
  save,
  watch,
  sourceName,
  synced = false,
  open,
  onToggle,
}: {
  item: UserItem
  seasons: SeasonMeta[]
  save: Save
  /** The tracking server's answer: which episodes it has (`have`). */
  watch: PlexWatch | undefined
  sourceName: string
  /** Sync is on: episodes the server has follow it (one you've watched there can still be unticked, after a check). */
  synced?: boolean
  /** Unfolded seasons, kept by the parent so they survive the section switching layouts. */
  open: ReadonlySet<number>
  onToggle: (season: number) => void
}) {
  const airedIn = airedCounter(item)
  const have = watch?.configured && watch.found ? watch.have : undefined
  const anyMissing =
    !!have &&
    seasons.some((s) => {
      if (overrideOf(item, s.season_number) === 'ignored') return false
      const on = new Set(have[s.season_number] ?? [])
      for (let e = 1; e <= airedIn(s); e++) if (!on.has(e)) return true
      return false
    })
  // Asked only when something's missing (Seerr knows which seasons are requested, and which can be).
  const server = sourceName === 'Plex' ? 'plex' : 'jellyfin'
  const seerr = useSeerrStatus(item.title, server, anyMissing)
  const seerrSeasons = seerr.data?.configured ? seerr.data.seasons : undefined
  const request = useRequestOnSeerr(item.title, server)
  const next = nextEpisode(item)
  const seen = watch?.configured && watch.found ? watch.seen : undefined
  const [confirming, setConfirming] = useState<{ season: number; episode: number; name: string } | null>(null)

  return (
    <>
    <ul aria-label="Seasons" className="divide-y divide-line border-t border-line">
      {seasons.map((s) => (
        <SeasonRow
          key={s.season_number}
          item={item}
          season={s}
          aired={airedIn(s)}
          have={have ? new Set(have[s.season_number] ?? []) : null}
          seen={seen ? new Set(seen[s.season_number] ?? []) : null}
          open={open.has(s.season_number)}
          onToggle={() => onToggle(s.season_number)}
          onConfirmUnwatch={(episode, name) => setConfirming({ season: s.season_number, episode, name })}
          seerr={seerrSeasons?.find((x) => x.number === s.season_number)}
          request={request}
          server={sourceName}
          next={next?.season === s.season_number ? next.episode : null}
          synced={synced}
          save={save}
        />
      ))}
    </ul>
    {confirming && (
      <ConfirmUnwatch
        key={`${confirming.season}:${confirming.episode}`}
        what={`${episodeCode(confirming)} ${confirming.name}`}
        server={sourceName}
        onConfirm={() => {
          void save(tickEpisodePatch(item, confirming.season, confirming.episode, false, true))
          setConfirming(null)
        }}
        onClose={() => setConfirming(null)}
      />
    )}
    </>
  )
}

/** "Mark unwatched?" for an episode the server says you've watched: sync won't tick it again until you do. */
function ConfirmUnwatch({ what, server, onConfirm, onClose }: { what: string; server: string; onConfirm: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
    // The answer you came for is Confirm: start there (showModal would pick the close button, the first one).
    d?.querySelector<HTMLButtonElement>('[data-confirm]')?.focus()
    // Esc: handled as Close (the dialog is ours to remove, so it never closes itself natively).
    const cancel = (e: Event) => {
      e.preventDefault()
      close.current()
    }
    d?.addEventListener('cancel', cancel)
    return () => d?.removeEventListener('cancel', cancel)
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby="unwatch-title"
      // A click on the backdrop (the dialog element itself, outside the panel) closes it.
      onClick={(e) => e.target === ref.current && onClose()}
      className="pop-in m-auto w-[calc(100%-2rem)] max-w-xs rounded-xl border border-line bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/60"
    >
      <div className="p-4">
        <div className="flex items-start justify-between gap-3">
          <h2 id="unwatch-title" className="text-base font-semibold">
            Mark unwatched?
          </h2>
          <button type="button" aria-label="Close" onClick={onClose} className="hit -mt-0.5 text-muted hover:text-fg">
            <X className="size-4" />
          </button>
        </div>
        <p className="mt-1 text-sm text-muted">
          {server} says you’ve watched {what}. It stays unwatched here until you tick it again.
        </p>
        <button
          type="button"
          data-confirm
          onClick={onConfirm}
          className="mt-4 h-10 w-full rounded-md bg-accent px-4 text-sm font-semibold text-accent-fg hover:brightness-105 active:scale-[0.98]"
        >
          Confirm
        </button>
      </div>
    </dialog>
  )
}

function SeasonRow({
  item,
  season: s,
  aired,
  have,
  seen,
  open,
  onToggle,
  onConfirmUnwatch,
  seerr,
  request,
  server,
  next,
  synced,
  save,
}: {
  item: UserItem
  season: SeasonMeta
  aired: number
  /** Episode numbers on the server; null when no server tracks the show. */
  have: Set<number> | null
  /** Of those, the ones watched there. */
  seen: Set<number> | null
  open: boolean
  onToggle: () => void
  onConfirmUnwatch: (episode: number, name: string) => void
  seerr: { requested: boolean; requestable: boolean } | undefined
  request: (seasons?: number[]) => Promise<unknown>
  server: string
  /** The Next up episode, when it's in this season. */
  next: number | null
  synced: boolean
  save: Save
}) {
  const n = s.season_number
  // Names are fetched from a hover or focus on the season, so they're usually in by the time it opens.
  const [warm, setWarm] = useState(false)
  const [requesting, setRequesting] = useState(false)
  const info = useSeasonEpisodes(item.title, n, open || warm)
  const loadingNames = open && info.isLoading
  const ignored = overrideOf(item, n) === 'ignored'
  const w = ignored ? 0 : watchedIn(item, s, aired)
  const done = !ignored && aired > 0 && w >= aired
  const pct = ignored ? 100 : aired > 0 ? (w / aired) * 100 : 0
  const listId = `season-${n}-episodes`

  // Names and dates from TMDB once unfolded; the airing season's stored dates until then (or signed out).
  const stored = airingDates(item)
  const announced = item.title.details?.next_episode_to_air as { season_number?: number; episode_number?: number; air_date?: string } | null | undefined
  const nameOf = (e: number) => info.data?.find((x) => x.n === e)?.name || `Episode ${e}`
  const dateOf = (e: number): string | null => {
    const fetched = info.data?.find((x) => x.n === e)?.air_date
    if (fetched) return fetched
    if (stored?.season_number === n && stored.air_dates[e - 1]) return stored.air_dates[e - 1]
    return announced?.season_number === n && announced.episode_number === e ? (announced.air_date ?? null) : null
  }

  const availOf = (e: number): Avail | null =>
    !have || e > aired ? null : have.has(e) ? 'available' : seerr?.requested ? 'requested' : 'missing'
  // While sync is on, an episode the server has is ticked by what you've watched there: one you haven't watched
  // there can't be ticked here, and unticking one you have asks first (sync won't tick it again).
  const onServer = (e: number) => synced && !!have?.has(e)
  const locked = (e: number) => onServer(e) && !seen?.has(e)
  let missing = 0
  let free = 0
  let freeWatched = 0
  for (let e = 1; e <= aired; e++) {
    if (availOf(e) === 'missing') missing++
    if (onServer(e)) continue
    free++
    if (episodeWatched(item, n, e)) freeWatched++
  }
  const anyLocked = free < aired

  const count = Math.max(s.episode_count, info.data?.length ?? 0)
  const upcoming = Math.max(0, count - aired)
  // Upcoming: the next one gets a row; the rest are one line.
  const rows = Array.from({ length: Math.min(count, aired + 1) }, (_, i) => i + 1)
  const later = upcoming - 1
  const laterDate = later > 0 ? dateOf(aired + 2) : null

  const startsShow = item.progress === 'wanted' && { progress: 'in_progress' as const }
  const tick = (e: number, on: boolean) => void save({ ...tickEpisodePatch(item, n, e, on), ...(on && startsShow) })
  // A whole season at once is a lot to put back by hand: it gets Undo.
  const markAll = (on: boolean) => {
    // An older per-season setting ("Watched" / "Unwatched") gives way to the ticks.
    const seasonOverrides = { ...(item.seasonOverrides ?? {}) }
    const hadSetting = delete seasonOverrides[String(n)]
    let cur: UserItem = { ...item, seasonOverrides }
    for (let e = 1; e <= aired; e++) if (!onServer(e)) cur = { ...cur, ...tickEpisodePatch(cur, n, e, on) }
    const before = {
      seasonOverrides: item.seasonOverrides ?? {},
      episodeOverrides: item.episodeOverrides ?? {},
      progress: item.progress,
      dates: { startedAt: item.startedAt ?? null, completedAt: item.completedAt ?? null, stalledAt: item.stalledAt ?? null },
    }
    void save({ episodeOverrides: cur.episodeOverrides ?? {}, ...(hadSetting && { seasonOverrides }), ...(on && startsShow) }, () =>
      toast({
        message: `Season ${n} marked ${on ? 'watched' : 'unwatched'}`,
        key: item.id,
        action: { label: 'Undo', onClick: () => void save(before) },
      }),
    )
  }
  const requestSeason = async () => {
    setRequesting(true)
    try {
      await request([n])
    } catch (err) {
      toast({ message: `Couldn’t request Season ${n}: ${friendlyError(err)}`, tone: 'error' })
    } finally {
      setRequesting(false)
    }
  }

  const track = () => {
    const seasonOverrides = { ...(item.seasonOverrides ?? {}) }
    delete seasonOverrides[String(n)]
    void save({ seasonOverrides })
  }

  const header = (
    <>
      <span className={clsx('flex w-24 shrink-0 items-center gap-1 text-sm', ignored ? 'text-faint line-through' : 'text-fg')}>
        <ChevronRight
          aria-hidden="true"
          className={clsx(
            'size-3.5 shrink-0 text-muted transition-transform duration-200 motion-reduce:transition-none',
            open && 'rotate-90',
            ignored && 'invisible',
          )}
        />
        Season {n}
      </span>
      <span
        role="img"
        aria-label={
          aired === 0 ? `Season ${n}: not aired yet` : ignored ? `Season ${n}: ignored` : `Season ${n}: ${w} of ${aired} aired episodes watched`
        }
        className="h-1 flex-1 overflow-hidden rounded-full bg-raised"
      >
        <span className={clsx('bar-fill block h-full', ignored ? 'bg-warn/70' : done ? 'bg-good' : 'bg-accent-ink')} style={{ width: `${pct}%` }} />
      </span>
      {/* Folded, a season with gaps on the server says so; open, the rows say it themselves. */}
      {missing > 0 && !open && <span className="shrink-0 text-xs text-warn">{missing} missing</span>}
      <span aria-hidden="true" className="w-16 shrink-0 text-right text-xs text-muted tabular-nums">
        {aired === 0 ? 'Not aired' : ignored ? 'Ignored' : `${w}/${aired}`}
      </span>
    </>
  )

  return (
    <li>
      {ignored ? (
        // Ignored (set before episodes could be ticked): counts as done until you track it again.
        <div className="flex min-h-10 items-center gap-3 sm:min-h-9">
          {header}
          <button type="button" onClick={track} className="hit shrink-0 text-xs text-muted hover:text-fg">
            Track
          </button>
        </div>
      ) : (
        // The season's name is the switch (the whole row, for an easy target): it unfolds the episodes beneath.
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          onClick={onToggle}
          onPointerEnter={() => setWarm(true)}
          onFocus={() => setWarm(true)}
          className="group flex min-h-10 w-full items-center gap-3 rounded text-left hover:[&>span:first-child]:text-accent-ink sm:min-h-9"
        >
          {header}
        </button>
      )}

      {!ignored && (
        // Unfolds smoothly (height to auto: interpolate-size is on in index.css); instantly with reduced motion.
        <div
          id={listId}
          hidden={!open}
          className="overflow-clip transition-[height,opacity,display] duration-200 ease-out [transition-behavior:allow-discrete] starting:h-0 starting:opacity-0 motion-reduce:transition-none [&[hidden]]:block [&[hidden]]:h-0 [&[hidden]]:opacity-0"
        >
          <ol className="pb-2">
            {rows.map((e) => {
              const out = e <= aired
              const on = out && episodeWatched(item, n, e)
              const isNext = next === e
              const name = nameOf(e)
              const date = dateOf(e)
              const avail = availOf(e)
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
                  <span className="w-5 shrink-0 text-xs text-faint tabular-nums">{String(e).padStart(2, '0')}</span>
                  {loadingNames ? (
                    <span aria-hidden="true" className="h-3 w-2/5 max-w-48 animate-pulse rounded bg-raised motion-reduce:animate-none" />
                  ) : (
                    <span title={name} className={clsx('min-w-0 flex-1 truncate text-sm', !out ? 'text-faint' : on ? 'text-muted' : 'text-fg')}>
                      {name}
                    </span>
                  )}
                  {loadingNames && <span className="sr-only">{name}</span>}
                </>
              )
              return (
                <li key={e} className="flex min-h-10 items-center gap-3 sm:min-h-8">
                  {out && locked(e) ? (
                    <span
                      title={on ? `Watched on ${server}` : `Not watched on ${server}`}
                      aria-label={`${episodeCode({ season: n, episode: e })} ${name}: ${on ? 'watched' : 'not watched'} on ${server}${isNext ? ' (next up)' : ''}`}
                      className="flex min-w-0 flex-1 items-center gap-2.5"
                    >
                      {label}
                    </span>
                  ) : out ? (
                    // The tick, number and name are one target: click anywhere on them to mark just this episode.
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      aria-label={`${episodeCode({ season: n, episode: e })} ${name}${isNext ? ' (next up)' : ''}`}
                      onClick={() => (on && onServer(e) ? onConfirmUnwatch(e, name) : tick(e, !on))}
                      className="group flex min-h-10 min-w-0 flex-1 items-center gap-2.5 rounded text-left sm:min-h-8"
                    >
                      {label}
                    </button>
                  ) : (
                    <span className="flex min-w-0 flex-1 items-center gap-2.5">{label}</span>
                  )}
                  {/* One slot on the right: what needs doing, or else the air date. */}
                  {avail === 'missing' ? (
                    seerr?.requestable ? (
                      <button
                        type="button"
                        disabled={requesting}
                        onClick={() => void requestSeason()}
                        aria-label={`${episodeCode({ season: n, episode: e })} isn’t on ${server}. Request Season ${n}`}
                        className="hit shrink-0 text-xs text-warn hover:underline disabled:opacity-60"
                      >
                        {requesting ? 'Requesting…' : 'Missing · Request'}
                      </button>
                    ) : (
                      <span className="shrink-0 text-xs text-warn" title={`Not on ${server}`}>
                        Missing
                      </span>
                    )
                  ) : avail === 'requested' ? (
                    <span className="shrink-0 text-xs text-muted">Requested</span>
                  ) : loadingNames ? (
                    <span aria-hidden="true" className="h-3 w-10 shrink-0 animate-pulse rounded bg-raised motion-reduce:animate-none" />
                  ) : date ? (
                    <span title={longDate(date)} className="shrink-0 text-xs text-faint tabular-nums">
                      {out ? shortDate(date) : `Out ${shortDate(date)}`}
                    </span>
                  ) : !out ? (
                    <span className="shrink-0 text-xs text-faint">Not announced</span>
                  ) : null}
                </li>
              )
            })}
            {later > 0 && (
              <li className="flex min-h-8 items-center pl-[26px] text-xs text-faint">
                {later} more coming{laterDate ? `, next ${shortDate(laterDate)}` : ''}
              </li>
            )}
          </ol>
          {anyLocked && <p className="pb-2 pl-[26px] text-xs text-faint">Ticked from what you’ve watched on {server}</p>}
          {/* With one episode to tick, the episode itself is the same click. */}
          {free > 1 && (
            <div className="pb-3 pl-[26px]">
              <button type="button" className="hit text-xs text-muted hover:text-fg" onClick={() => markAll(freeWatched < free)}>
                {freeWatched < free ? `Mark all ${free} watched` : 'Mark all unwatched'}
              </button>
            </div>
          )}
        </div>
      )}
    </li>
  )
}
