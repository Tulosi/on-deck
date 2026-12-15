// Title page, TV — seasons, Watched up to, Plex sync and the next episode.
import { labelClass, selectClass, pillButton, SyncedPill } from './trackingParts'
import { useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { RollingText } from './RollingText'
import { Loader2, RefreshCw } from 'lucide-react'
import { friendlyError, type PlexWatch } from '../lib/integrations'
import { type ItemPatch } from '../lib/library'
import { episodeCode } from '../lib/release'
import { nextEpisode, upNext } from '../lib/home'
import { useSeasonEpisodes } from '../lib/episodes'
import { airedCounter, completion, overrideOf, type SeasonMeta } from '../lib/seasons'
import { SeasonList } from './SeasonList'
import { type UserItem } from '../types'

/** The most recent aired episode outside ignored seasons — "caught up" when marking a show Watched. */
export function latestAired(item: UserItem, seasons: SeasonMeta[]): { season: number; episode: number } | null {
  const airedIn = airedCounter(item)
  for (let i = seasons.length - 1; i >= 0; i--) {
    if (overrideOf(item, seasons[i].season_number) === 'ignored') continue
    const n = airedIn(seasons[i])
    if (n > 0) return { season: seasons[i].season_number, episode: n }
  }
  return null
}

/** "Watched up to" label with a completion bar: watched / aired episodes. */
export function WatchedHeading({ item, seasons, checking }: { item: UserItem; seasons: SeasonMeta[]; checking?: boolean }) {
  const { watched, ignored, aired } = completion(item, seasons)
  const watchedPct = aired > 0 ? (watched / aired) * 100 : 0
  const ignoredPct = aired > 0 ? (ignored / aired) * 100 : 0
  const done = aired > 0 && watched + ignored >= aired
  const tip = `${Math.round(watchedPct)}% watched` + (ignored > 0 ? `, ${Math.round(ignoredPct)}% ignored` : '')
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <p className={clsx(labelClass, 'flex items-center gap-1.5')}>
        Progress
        {/* Inline, so it takes no extra space while Plex is being checked. */}
        {checking && (
          <span className="flex items-center gap-1" title="Checking your watch history">
            <Loader2 className="size-3 animate-spin" /> Checking…
          </span>
        )}
      </p>
      {aired > 0 && (
        <div className="flex items-center gap-2" title={tip}>
          {/* Watched (accent, green when everything's accounted for) then ignored (pale orange) then the rest. */}
          <div
            role="progressbar"
            aria-label="Episodes watched"
            aria-valuetext={tip}
            aria-valuemin={0}
            aria-valuemax={aired}
            aria-valuenow={watched + ignored}
            className="flex h-1.5 w-28 overflow-hidden rounded-full bg-faint/55"
          >
            <div className={clsx('bar-fill h-full', done ? 'bg-good' : 'bg-accent-ink')} style={{ width: `${watchedPct}%` }} />
            <div className="bar-fill h-full bg-warn/80" style={{ width: `${ignoredPct}%` }} />
          </div>
          {/* Ignored episodes are tallied in the count (they're "accounted for"), and also shown on their own. */}
          <span className="font-mono text-xs text-muted">
            {watched + ignored} / {aired}
            {ignored > 0 && <span className="text-warn">, {ignored} ignored</span>}
          </span>
        </div>
      )}
    </div>
  )
}

/**
 * Season + episode dropdowns, limited to the show's actual seasons and episode counts. `value` null = not
 * started: the episode menu reads "Not started" until you pick one.
 */
export function EpisodePicker({
  seasons,
  value,
  onChange,
}: {
  seasons: SeasonMeta[]
  value: { season: number; episode: number } | null
  onChange: (next: { season: number; episode: number }) => void
}) {
  const [pickedSeason, setPickedSeason] = useState<number | null>(null)
  const season = seasons.find((s) => s.season_number === (value?.season ?? pickedSeason)) ?? seasons[0]
  const episodes = season?.episode_count ?? 1
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        aria-label="Season"
        value={season?.season_number}
        onChange={(e) => {
          // Not started yet: changing the season only changes the episode list; nothing is saved until an episode is picked.
          if (!value) setPickedSeason(Number(e.target.value))
          else onChange({ season: Number(e.target.value), episode: 1 })
        }}
        className={selectClass}
      >
        {seasons.map((s) => (
          <option key={s.season_number} value={s.season_number}>
            Season {s.season_number}
          </option>
        ))}
      </select>
      <select
        aria-label="Episode"
        value={value ? Math.min(value.episode, episodes) : 0}
        onChange={(e) => Number(e.target.value) > 0 && onChange({ season: season.season_number, episode: Number(e.target.value) })}
        className={selectClass}
      >
        {!value && <option value={0}>Not started</option>}
        {Array.from({ length: episodes }, (_, i) => i + 1).map((n) => (
          <option key={n} value={n}>
            Episode {n}
          </option>
        ))}
      </select>
      <span className="text-xs text-faint">
        of <span className="font-mono">{episodes}</span>
      </span>
    </div>
  )
}

/**
 * "Watched up to" for TV — one source of truth at a time:
 *  - Sync on (show found on the user's Plex or Jellyfin, not overridden): read-only, mirrors that server.
 *  - Overridden, or on neither: the user's own dropdowns.
 */
export function TvProgressSection({
  item,
  seasons,
  watch,
  loading,
  error,
  onRefresh,
  sourceName = 'Plex',
  save,
}: {
  item: UserItem
  seasons: SeasonMeta[]
  watch: PlexWatch | undefined
  loading: boolean
  error: unknown
  onRefresh: () => void
  /** The server that tracks this title: "Plex" or "Jellyfin". */
  sourceName?: string
  save: (patch: ItemPatch, onSaved?: () => void) => Promise<unknown>
}) {
  // Which seasons are unfolded. Held here, above both layouts below, so a season stays open when the server
  // answers (or answers again) and the section switches between synced and manual.
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set())
  const toggle = (n: number) =>
    setOpen((cur) => {
      const next = new Set(cur)
      if (!next.delete(n)) next.add(n)
      return next
    })

  const plexFound = !!(watch?.configured && watch.found)
  const syncOn = plexFound && item.plexSync !== false
  const plexLast = watch?.configured && watch.found ? (watch.lastWatched ?? null) : null
  const server = watch?.configured && watch.found ? watch.server : null
  const tv = item.tvProgress ?? null

  const syncButton = (
    <button type="button" onClick={onRefresh} disabled={loading} className={pillButton}>
      <RefreshCw className={clsx('size-3', loading && 'animate-spin')} /> Sync from {sourceName}
    </button>
  )

  // ── Manual ──
  // Always shown for shows that aren't dropped (even at "not started"), so the section is there from the first
  // moment and nothing below it jumps when Plex answers.
  const showPicker = seasons.length > 0 && (item.progress !== 'dropped' || !!item.tvProgress || plexFound)
  const checkingPlex = !watch && loading
  let note: ReactNode = null
  if (plexFound && item.plexSync === false) {
    note = (
      <>
        Manual override
        {plexLast && (
          <>
            . {sourceName} says <span className="font-mono text-fg">{episodeCode(plexLast)}</span>
          </>
        )}
        <button type="button" onClick={() => save({ plexSync: true })} className={pillButton}>
          <RefreshCw className="size-3" /> Use {sourceName} sync
        </button>
      </>
    )
  } else if (error) {
    note = (
      <>
        <span className="text-bad">
          {sourceName} sync failed: {friendlyError(error)} Your last saved progress is shown.
        </span>
        {syncButton}
      </>
    )
  } else if (watch?.configured && !watch.found && watch.reason === 'no_reachable_server') {
    note = <>Couldn’t reach your Plex server. Your last saved progress is shown. {syncButton}</>
  } else if (!showPicker && checkingPlex) {
    note = 'Checking your watch history…'
  }

  const showList = seasons.length > 0 && (syncOn || showPicker)
  if (!syncOn && !showPicker && !note) return null
  return (
    <div className="space-y-1.5">
      {syncOn ? (
        // ── Synced: "watched up to" is the server's ──
        <>
          <WatchedHeading item={item} seasons={seasons} />
          <div className="flex flex-wrap items-center gap-2">
            {/* Labelled, so it doesn't read as a second "next" under Next up's episode. */}
            <span className="flex h-9 items-center gap-1.5 rounded-lg border border-line bg-bg px-3 text-sm text-fg">
              {plexLast ? (
                <>
                  <span className="text-muted">Last watched</span>
                  <span className="font-mono">{episodeCode(plexLast)}</span>
                </>
              ) : (
                'Nothing watched yet'
              )}
            </span>
            <span className="text-xs text-muted">{server}</span>
            <div className="ml-auto flex flex-wrap gap-2">
              <SyncedPill loading={loading} onRefresh={onRefresh} server={server} source={sourceName} />
              <button type="button" onClick={() => save({ plexSync: false })} className={pillButton}>
                Override
              </button>
            </div>
          </div>
          {error ? (
            <p className="text-xs text-bad">
              {sourceName} sync failed: {friendlyError(error)} Your last saved progress is shown.
            </p>
          ) : null}
        </>
      ) : (
        <>
          {showPicker && (
            <>
              <WatchedHeading item={item} seasons={seasons} checking={checkingPlex} />
              <div className="flex flex-wrap items-center gap-3">
                <EpisodePicker
                  seasons={seasons}
                  value={tv}
                  onChange={(next) =>
                    save({
                      tvProgress: next,
                      ...(item.progress === 'wanted' && { progress: 'in_progress' as const }),
                    })
                  }
                />
                {item.tvProgress && (
                  <button type="button" onClick={() => save({ tvProgress: null })} className="hit text-xs text-muted hover:text-fg">
                    Clear
                  </button>
                )}
              </div>
            </>
          )}
          {note && <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">{note}</div>}
        </>
      )}
      {/* Same place in both layouts, so switching between them doesn't rebuild it. */}
      {showList && (
        <SeasonList
          item={item}
          seasons={seasons}
          save={save}
          watch={watch}
          sourceName={sourceName}
          synced={syncOn}
          open={open}
          onToggle={toggle}
        />
      )}
    </div>
  )
}

/**
 * TV: the next episode, set large, with the one bold action on the page when it's out and yours to mark
 * (Plex isn't tracking the show). Hidden when there's nothing next (caught up, or no season data).
 */
export function NextUp({
  item,
  ep,
  synced = false,
  mark,
  watch,
  sourceName = 'Plex',
}: {
  item: UserItem
  /** The episode "Mark watched" saves, when it's offered. */
  ep: { season: number; episode: number } | null
  /** The server is syncing the show: the button is still there, but quieter (sync usually does it for you). */
  synced?: boolean
  mark: (ep: { season: number; episode: number }) => void
  /** The tracking server's answer, to say when the episode isn't on it. */
  watch?: PlexWatch
  sourceName?: string
}) {
  const next = upNext(item)
  const at = nextEpisode(item)
  // Its name, from the same per-season list the episode breakdown uses (cached, so unfolding it costs nothing).
  const info = useSeasonEpisodes(item.title, at?.season ?? 0, !!at && !!next.value)
  if (!next.value || item.progress === 'dropped' || next.note === 'Last watched') return null
  const name = at ? info.data?.find((e) => e.n === at.episode)?.name : null
  const have = watch?.configured && watch.found ? watch.have : undefined
  // Out, but not on your server: worth saying instead of "Out now".
  const notOnServer = !!at && next.note === 'Out now' && !!have && !(have[at.season] ?? []).includes(at.episode)
  return (
    <div className="border-t border-line pt-4">
      <div className="flex items-baseline justify-between gap-3">
        <p className={labelClass}>Next up</p>
        {notOnServer ? (
          <p className="text-xs text-warn">Not on {sourceName}</p>
        ) : (
          next.note && <p className="text-xs text-muted">{next.note}</p>
        )}
      </div>
      <p className="mt-1 font-mono text-3xl leading-tight font-medium tracking-tight text-fg">
        <RollingText text={next.value} />
      </p>
      {name && (
        <p title={name} className="mt-0.5 truncate text-sm text-muted">
          {name}
        </p>
      )}
      {ep && (
        <button
          type="button"
          onClick={() => mark(ep)}
          aria-keyshortcuts="w"
          title="Mark watched (W)"
          className={clsx(
            'mt-3 h-11 w-full rounded-md px-4 text-sm active:scale-[0.98] sm:w-auto',
            synced ? 'border border-line text-fg hover:bg-raised' : 'bg-accent font-semibold text-accent-fg hover:brightness-105',
          )}
        >
          Mark {episodeCode(ep)} watched
        </button>
      )}
    </div>
  )
}
