// Title page, TV: one row per season (watched of aired), each unfolding to its episodes. Click an episode to mark
// just that one watched or not; rows show the episode's air date, or what needs doing when it isn't on your server.
// Reviewed as a mockup first (docs/UX-REVIEW-EPISODES.md).
import { useState } from 'react'
import { ConfirmDialog } from './ConfirmDialog'
import clsx from 'clsx'
import { Check, ChevronRight } from 'lucide-react'
import { friendlyError, useRequestOnSeerr, useSeerrStatus, type PlexWatch } from '../lib/integrations'
import type { ItemPatch } from '../lib/library'
import { useSeasonEpisodes } from '../lib/episodes'
import { nextEpisode } from '../lib/home'
import { episodeCode } from '../lib/release'
import {
  airedCounter,
  airingDates,
  episodeWatched,
  holdKey,
  overrideOf,
  tickEpisodePatch,
  watchedIn,
  type SeasonMeta,
} from '../lib/seasons'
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
  // One episode's synopsis open at a time, across all seasons: Next up's to begin with (the one you'll watch).
  const [synopsis, setSynopsis] = useState<string | null>(() => (next ? `${next.season}:${next.episode}` : null))
  // Room for the year after "Season N" only when some season has one, so the bars still line up.
  const withYears = seasons.some((s) => !!s.air_date)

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
            withYears={withYears}
            synopsis={synopsis?.startsWith(`${s.season_number}:`) ? Number(synopsis.split(':')[1]) : null}
            onSynopsis={(e) => setSynopsis((cur) => (cur === `${s.season_number}:${e}` ? null : `${s.season_number}:${e}`))}
            save={save}
          />
        ))}
      </ul>
      {confirming && (
        // "Mark unwatched?" for an episode the server says you've watched: sync won't tick it again until you do.
        <ConfirmDialog
          key={`${confirming.season}:${confirming.episode}`}
          title="Mark unwatched?"
          confirmLabel={`Mark ${episodeCode(confirming)} unwatched`}
          onConfirm={() => {
            void save(tickEpisodePatch(item, confirming.season, confirming.episode, false, true))
            setConfirming(null)
          }}
          onClose={() => setConfirming(null)}
        >
          {sourceName} says you’ve watched {episodeCode(confirming)} {confirming.name}. It stays unwatched here until you tick it again.
        </ConfirmDialog>
      )}
    </>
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
  withYears,
  synopsis,
  onSynopsis,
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
  withYears: boolean
  /** The episode whose synopsis is unfolded, if it's in this season. */
  synopsis: number | null
  onSynopsis: (episode: number) => void
  save: Save
}) {
  const n = s.season_number
  // Names are fetched when the season first opens (skeleton rows until they're in), and kept once fetched.
  // Not on hover: on iPhone a tap "hovers" first, and if that starts work (a fetch, a re-render) while the page
  // is still changing, Safari treats the tap as a hover and drops the click, so the season didn't open.
  const [requesting, setRequesting] = useState(false)
  const info = useSeasonEpisodes(item.title, n, open)
  const loadingNames = open && info.isLoading
  const ignored = overrideOf(item, n) === 'ignored'
  const w = ignored ? 0 : watchedIn(item, s, aired)
  const done = !ignored && aired > 0 && w >= aired
  const pct = ignored ? 100 : aired > 0 ? (w / aired) * 100 : 0
  const listId = `season-${n}-episodes`

  // Names and dates from TMDB once unfolded; the airing season's stored dates until then (or signed out).
  const stored = airingDates(item)
  const announced = item.title.details?.next_episode_to_air as
    { season_number?: number; episode_number?: number; air_date?: string } | null | undefined
  const nameOf = (e: number) => info.data?.find((x) => x.n === e)?.name || `Episode ${e}`
  const overviewOf = (e: number) => info.data?.find((x) => x.n === e)?.overview || null
  const dateOf = (e: number): string | null => {
    const fetched = info.data?.find((x) => x.n === e)?.air_date
    if (fetched) return fetched
    if (stored?.season_number === n && stored.air_dates[e - 1]) return stored.air_dates[e - 1]
    return announced?.season_number === n && announced.episode_number === e ? (announced.air_date ?? null) : null
  }

  const availOf = (e: number): Avail | null =>
    !have || e > aired ? null : have.has(e) ? 'available' : seerr?.requested ? 'requested' : 'missing'
  // While sync is on, an episode the server has follows what you've watched there, unless you set it here: a
  // tick against the server is held (e.g. earlier seasons watched on another service) until the server agrees.
  // Unticking one the server has as watched asks first.
  const onServer = (e: number) => synced && !!have?.has(e)
  const patchFor = (cur: UserItem, e: number, on: boolean) => tickEpisodePatch(cur, n, e, on, onServer(e) && on !== !!seen?.has(e))
  let missing = 0
  let watchedCount = 0
  let anyOnServer = false
  for (let e = 1; e <= aired; e++) {
    if (availOf(e) === 'missing') missing++
    if (onServer(e)) anyOnServer = true
    if (episodeWatched(item, n, e)) watchedCount++
  }

  const count = Math.max(s.episode_count, info.data?.length ?? 0)
  const upcoming = Math.max(0, count - aired)
  // Upcoming: the next one gets a row; the rest are one line.
  const rows = Array.from({ length: Math.min(count, aired + 1) }, (_, i) => i + 1)
  const later = upcoming - 1
  const laterDate = later > 0 ? dateOf(aired + 2) : null

  const held = (e: number) => holdKey(n, e) in (item.episodeOverrides ?? {})
  const startsShow = item.progress === 'wanted' && { progress: 'in_progress' as const }
  // One episode is easy to put back by hand, but also easy to tick by mistake (the name beside it is a different
  // button), so it says what it did, with Undo.
  const tick = (e: number, on: boolean) => {
    const before = {
      episodeOverrides: item.episodeOverrides ?? {},
      progress: item.progress,
      dates: { startedAt: item.startedAt ?? null, completedAt: item.completedAt ?? null, stalledAt: item.stalledAt ?? null },
    }
    void save({ ...patchFor(item, e, on), ...(on && startsShow) }, () =>
      toast({
        message: `Marked ${episodeCode({ season: n, episode: e })} ${on ? 'watched' : 'unwatched'}`,
        key: item.id,
        action: { label: 'Undo', onClick: () => void save(before) },
      }),
    )
  }
  // A whole season at once is a lot to put back by hand: it gets Undo.
  const markAll = (on: boolean) => {
    // An older per-season setting ("Watched" / "Unwatched") gives way to the ticks.
    const seasonOverrides = { ...(item.seasonOverrides ?? {}) }
    const hadSetting = delete seasonOverrides[String(n)]
    let cur: UserItem = { ...item, seasonOverrides }
    for (let e = 1; e <= aired; e++) cur = { ...cur, ...patchFor(cur, e, on) }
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
      <span
        className={clsx(
          'flex shrink-0 items-center gap-1 text-sm',
          withYears ? 'w-34' : 'w-24',
          ignored ? 'text-faint line-through' : 'text-fg',
        )}
      >
        <ChevronRight
          aria-hidden="true"
          className={clsx(
            'size-3.5 shrink-0 text-muted transition-transform duration-200 motion-reduce:transition-none',
            open && 'rotate-90',
            ignored && 'invisible',
          )}
        />
        Season {n}
        {/* The year it started airing (or is due to), quieter than the name. */}
        {s.air_date && <span className="ml-1 text-xs text-faint tabular-nums sm:ml-2.5">{s.air_date.slice(0, 4)}</span>}
      </span>
      <span
        role="img"
        aria-label={
          aired === 0
            ? `Season ${n}: not aired yet`
            : ignored
              ? `Season ${n}: ignored`
              : `Season ${n}: ${w} of ${aired} aired episodes watched`
        }
        className="h-1 flex-1 overflow-hidden rounded-full bg-raised"
      >
        <span
          className={clsx('bar-fill block h-full', ignored ? 'bg-warn/70' : done ? 'bg-good' : 'bg-accent-ink')}
          style={{ width: `${pct}%` }}
        />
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
        <div className="flex min-h-11 items-center gap-3 sm:min-h-9">
          {header}
          <button type="button" onClick={track} className="hit shrink-0 text-xs text-muted hover:text-fg">
            Track
          </button>
        </div>
      ) : (
        // The season's name is the switch (the whole row, for an easy target): it unfolds the episodes beneath.
        // Pressed, its contents shrink, not the row: a row this wide shrinking pulled its edge (where the arrow is)
        // out from under the pointer, so the release landed outside it and the click never happened.
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          onClick={onToggle}
          className="group flex min-h-11 w-full items-center gap-3 rounded text-left hover:[&>span:first-child]:text-accent-ink sm:min-h-9 no-press motion-safe:[&:active>*]:scale-[0.97] [&>*]:transition-[scale] [&>*]:duration-150"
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
              const overview = loadingNames ? null : overviewOf(e)
              const unfolded = synopsis === e && !!overview
              const synopsisId = `s${n}e${e}-synopsis`
              const tickMark = (
                // Ticks sit under the season's chevron. Watched: just the check. Unwatched: a faint ring.
                <>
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
                </>
              )
              const nameClass = clsx('text-sm', !out ? 'text-faint' : on ? 'text-muted' : 'text-fg')
              return (
                <li key={e}>
                  <div className="flex min-h-11 items-center gap-2.5 sm:min-h-8">
                    {out ? (
                      // The tick and number mark just this episode; the name (next to it) unfolds the synopsis.
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={on}
                        aria-label={`${episodeCode({ season: n, episode: e })} ${name}${isNext ? ' (next up)' : ''}`}
                        title={held(e) ? `Set by hand (${server} has it as ${seen?.has(e) ? 'watched' : 'not watched'})` : undefined}
                        onClick={() => (on && onServer(e) && seen?.has(e) && !held(e) ? onConfirmUnwatch(e, name) : tick(e, !on))}
                        className="group ring-inset flex min-h-11 shrink-0 items-center gap-2.5 rounded sm:min-h-8"
                      >
                        {tickMark}
                      </button>
                    ) : (
                      <span className="flex shrink-0 items-center gap-2.5">{tickMark}</span>
                    )}
                    {loadingNames ? (
                      <>
                        <span
                          aria-hidden="true"
                          className="h-3 w-2/5 max-w-48 animate-pulse rounded bg-raised motion-reduce:animate-none"
                        />
                        <span className="sr-only">{name}</span>
                        <span className="flex-1" />
                      </>
                    ) : overview ? (
                      <button
                        type="button"
                        aria-expanded={unfolded}
                        aria-controls={synopsisId}
                        onClick={() => onSynopsis(e)}
                        title={unfolded ? undefined : name}
                        className={clsx(
                          'min-h-11 min-w-0 flex-1 rounded text-left hover:text-accent-ink sm:min-h-8',
                          nameClass,
                          unfolded ? 'py-1.5' : 'truncate',
                        )}
                      >
                        {name}
                      </button>
                    ) : (
                      <span title={name} className={clsx('min-w-0 flex-1 truncate', nameClass)}>
                        {name}
                      </span>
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
                  </div>
                  {overview && (
                    // Lined up under the name. One at a time, so the list never turns into a wall of text.
                    <p id={synopsisId} hidden={!unfolded} className="max-w-prose pr-2 pb-2.5 pl-[56px] text-sm/relaxed text-muted">
                      {overview}
                    </p>
                  )}
                </li>
              )
            })}
            {later > 0 && (
              <li className="flex min-h-8 items-center pl-[26px] text-xs text-faint">
                {later} more coming{laterDate ? `, next ${shortDate(laterDate)}` : ''}
              </li>
            )}
          </ol>
          {anyOnServer && (
            <p className="pb-2 pl-[26px] text-xs text-faint">
              Follows what you watch on {server}. Ticks you change here stay as you set them.
            </p>
          )}
          {/* With one episode out, the episode itself is the same click. */}
          {aired > 1 && (
            <div className="pb-3 pl-[26px]">
              <button type="button" className="hit text-xs text-muted hover:text-fg" onClick={() => markAll(watchedCount < aired)}>
                {watchedCount < aired ? `Mark all ${aired} watched` : 'Mark all unwatched'}
              </button>
            </div>
          )}
        </div>
      )}
    </li>
  )
}
