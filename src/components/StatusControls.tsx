import { useEffect, useRef, useState } from 'react'
import { ConfirmDialog } from './ConfirmDialog'
import clsx from 'clsx'
import { PriorityScale } from './PriorityScale'
import { Check, Library, RotateCcw, Star, ThumbsDown, ThumbsUp } from 'lucide-react'
import { useTrackedWatch } from '../lib/integrations'
import type { ItemPatch } from '../lib/library'
import { statusesFor, statusLabel } from '../lib/statusLabels'
import { plexPatch } from '../../supabase/functions/_shared/plexApply.ts'
import { plexStateOf } from '../lib/plexSync'
import { episodeCode } from '../lib/release'
import { nextEpisode, upNext } from '../lib/home'
import { useKeys, useStatusKeys } from '../lib/shortcuts'
import { toast } from '../lib/toast'
import {
  airedCounter,
  completion,
  episodeWatched,
  isOngoing,
  overrideOf,
  seasonsOf,
  tickEpisodePatch,
  watchEpisodePatch,
} from '../lib/seasons'
import { type MediaType, type Progress, type UserItem } from '../types'
import { labelClass, Segmented, ArchiveButton, Toggle, Notes, useSaver, SaveState } from './trackingParts'
import { latestAired, TvProgressSection, NextUp } from './TvProgress'
import { MovieProgressSection, AvailabilityBadge } from './MovieProgress'
import { jfName } from '../lib/jfName'
import { gameSourceName, onBothStores, playedOf } from '../lib/gameSource'

/**
 * The main action on a title page, placed right under the title: Status, plus how far along you are
 * (episode for TV, watched state for movies, Steam / GOG playtime for games).
 * Top right: "Owned" (games/books; every tracked title is already in the Library, so it isn't called that) or source availability (movies/TV).
 * Rating, priority and notes live further down, in <TrackingDetails>.
 */
/** An item's status dates, as Undo needs them. */
const datesOf = (i: UserItem) => ({ startedAt: i.startedAt ?? null, completedAt: i.completedAt ?? null, stalledAt: i.stalledAt ?? null })

export function StatusControls({ item }: { item: UserItem }) {
  const { save, pending, error, retry } = useSaver(item)
  const type = item.title.mediaType

  // Shows have one "done" option: Caught up while more episodes are coming, Watched once the show has ended.
  const ongoingShow = type === 'tv' && isOngoing(item)
  const doneValue: Progress = ongoingShow ? 'caught_up' : 'completed'
  // Per-type wording and options (Games / Books also get Stalled).
  const progressOptions: { value: Progress; label: string }[] = statusesFor(type, {
    ongoingShow,
    earlyAccess: type === 'game' && item.title.details?.early_access === true,
    current: item.progress,
  }).map((p) => ({
    value: p,
    label: statusLabel(p, type),
  }))
  // A show stored as the other "done" state (e.g. Watched, then renewed) still shows the done option selected.
  const shownProgress: Progress =
    type === 'tv' && (item.progress === 'caught_up' || item.progress === 'completed') ? doneValue : item.progress
  const seasons = seasonsOf(item)
  // ── Plex / Jellyfin watch history → "Watched up to" (TV) ──
  // One server tracks each title (the one picked below when it's on both). While sync is on for this show,
  // Watched up to mirrors that server exactly (forwards or backwards).
  // Progress: Wanted → In Progress once anything is watched; Watched once the final episode of an
  // ended/cancelled show is watched. A Dropped show is never changed.
  const plexWatch = useTrackedWatch(item)
  // Games: play time from Steam or GOG (the one picked below when it's on both).
  const played = playedOf(item)
  // "Track from": every server that has this title. Each of your Plex servers is its own choice ("plex:<machine id>",
  // named when there's more than one), plus Jellyfin / Emby.
  const plexData = plexWatch.plex.data
  const plexOn = plexData?.configured && plexData.found ? (plexData.servers ?? [{ id: plexData.serverId ?? '', name: 'Plex' }]) : []
  const jfData = plexWatch.jellyfin.data
  const trackOptions = [
    ...plexOn.map((s) => ({ value: `plex:${s.id}`, label: plexOn.length > 1 ? s.name : 'Plex' })),
    ...(jfData?.configured && jfData.found ? [{ value: 'jellyfin', label: jfName() }] : []),
  ]
  const trackValue =
    plexWatch.source === 'jellyfin'
      ? 'jellyfin'
      : `plex:${(plexData?.configured && plexData.found && plexData.serverId) || plexOn[0]?.id || ''}`
  const plexSyncActive = !!(plexWatch.data?.configured && plexWatch.data.found && item.plexSync !== false)
  const lastApplied = useRef<string | null>(null)
  useEffect(() => {
    const w = plexWatch.data
    if (type !== 'tv' || !w || !w.configured || !w.found || item.plexSync === false) return
    const patch = plexPatch(plexStateOf(item), w)
    if (!patch) return
    // Keyed on the change *and* the current state: guards against re-sending while a save is in flight, but
    // a fresh mismatch (e.g. the user cleared it, then turned sync back on) is always applied.
    const key = `${item.id}:${plexWatch.source}:${JSON.stringify(patch)}<-${JSON.stringify([item.tvProgress, item.episodeOverrides])}`
    if (lastApplied.current === key) return
    lastApplied.current = key
    void save({ ...patch, fromPlex: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plexWatch.data, item.id, item.tvProgress, item.episodeOverrides, item.seasonOverrides, item.progress, item.plexSync])

  // ── Plex watch state → Status (movies) ──
  // Forward only: started → In Progress (from Wanted); finished → Watched (from Wanted / In Progress).
  // Never moves a movie backwards (it may have been watched outside Plex) and never touches Dropped.
  useEffect(() => {
    const w = plexWatch.data
    if (type !== 'movie' || !w || !w.configured || !w.found || !w.movie || item.plexSync === false) return
    const next = plexPatch(plexStateOf(item), w)?.progress ?? null
    if (!next) return
    const key = `${item.id}:${plexWatch.source}:${w.movie.state}<-${item.progress}`
    if (lastApplied.current === key) return
    lastApplied.current = key
    void save({ progress: next, fromPlex: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plexWatch.data, item.id, item.progress, item.plexSync])

  // Status change, from a tap or the number keys. A show marked Caught up / Watched gets every aired episode marked
  // watched (ignored seasons aside). Synced with Plex / Jellyfin, the ones the server doesn't have as watched are
  // held as watched by hand, so sync keeps them and still moves "watched up to" from what you watch there.
  const setProgress = (progress: Progress) => {
    const done = type === 'tv' && (progress === 'completed' || progress === 'caught_up')
    const cur = item.tvProgress ?? null
    const c = done ? completion(item, seasons) : null
    const left = c ? c.aired - c.watched - c.ignored : 0
    let marks: ItemPatch | null = null
    if (done && !plexSyncActive) {
      const to = latestAired(item, seasons)
      const moves = !!to && (left > 0 || !cur || cur.season !== to.season || cur.episode !== to.episode)
      if (moves) {
        // Up to the latest aired episode, with no gaps or "Unwatched" seasons left (ignored seasons stay ignored).
        const keep = Object.fromEntries(Object.entries(item.seasonOverrides ?? {}).filter(([, v]) => v === 'ignored'))
        marks = { tvProgress: to, episodeOverrides: {}, seasonOverrides: keep }
      }
    } else if (done && left > 0) {
      const w = plexWatch.data
      const have = w?.configured && w.found ? w.have : undefined
      const seen = w?.configured && w.found ? w.seen : undefined
      const airedIn = airedCounter(item)
      let next: UserItem = item
      for (const s of seasons) {
        const n = s.season_number
        if (overrideOf(item, n) === 'ignored') continue
        for (let e = 1, aired = airedIn(s); e <= aired; e++) {
          if (episodeWatched(next, n, e)) continue
          const onServer = !!have?.[n]?.includes(e)
          next = { ...next, ...tickEpisodePatch(next, n, e, true, onServer && !seen?.[n]?.includes(e)) }
        }
      }
      marks = { episodeOverrides: next.episodeOverrides ?? {} }
    }
    if (progress === item.progress && !marks) return
    // Marking episodes watched you haven't ticked: say how many first, and let the status change on its own.
    if (marks && left > 0) return setAsking({ progress, marks, left })
    apply(progress, marks, left)
  }
  const [asking, setAsking] = useState<{ progress: Progress; marks: ItemPatch; left: number } | null>(null)
  const apply = (progress: Progress, marks: ItemPatch | null, left: number) => {
    const cur = item.tvProgress ?? null
    // Every change says what it did, with Undo that puts back the status, place and dates exactly (Want to…
    // clears the started and finished dates, so a stray key mustn't lose them).
    const before = {
      progress: item.progress,
      tvProgress: cur,
      episodeOverrides: item.episodeOverrides ?? {},
      seasonOverrides: item.seasonOverrides ?? {},
      dates: datesOf(item),
    }
    // The toast comes with the save, so it also shows when a failed save goes through on Retry.
    const message = !marks
      ? `Set to ${statusLabel(progress, type)}`
      : left > 1
        ? `Marked ${left} episodes watched`
        : left === 1
          ? 'Marked 1 episode watched'
          : `Marked watched up to ${episodeCode(marks.tvProgress!)}`
    void save({ progress, ...marks }, () => toast({ message, key: item.id, action: { label: 'Undo', onClick: () => void save(before) } }))
  }
  // The episode a one-tap "Mark watched" saves. While the server syncs the show it's still offered (quieter): a
  // tick held by hand, as in the episode list, until the server agrees.
  const markable = (): { season: number; episode: number } | null => {
    const u = upNext(item)
    if (u.watchable) return u.watchable
    return plexSyncActive && u.note === 'Out now' ? nextEpisode(item) : null
  }
  // Next episode watched, from the button or W. Undo puts back the episode (and status) from before.
  const markNext = (ep: { season: number; episode: number }) => {
    const before = {
      tvProgress: item.tvProgress ?? null,
      episodeOverrides: item.episodeOverrides ?? {},
      progress: item.progress,
      dates: datesOf(item),
    }
    const w = plexWatch.data
    const onServer = !!(w?.configured && w.found && w.have?.[ep.season]?.includes(ep.episode))
    const patch = plexSyncActive ? tickEpisodePatch(item, ep.season, ep.episode, true, onServer) : watchEpisodePatch(item, ep)
    void save({ ...patch, ...(item.progress === 'wanted' && { progress: 'in_progress' as const }) }, () =>
      toast({ message: `Marked ${episodeCode(ep)} watched`, key: item.id, action: { label: 'Undo', onClick: () => void save(before) } }),
    )
  }
  useStatusKeys(progressOptions.map((o) => o.label))
  useKeys((key) => {
    const n = Number(key)
    if (Number.isInteger(n) && n >= 1 && n <= progressOptions.length) {
      setProgress(progressOptions[n - 1].value)
      return true
    }
    if (key.toLowerCase() === 'w' && type === 'tv') {
      const ep = markable()
      if (!ep || item.progress === 'dropped') return
      markNext(ep)
      return true
    }
  })
  return (
    <section className="space-y-4 rounded-lg border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-lg font-semibold tracking-tight text-fg">Tracking</h2>
          <SaveState pending={pending} error={error} onRetry={retry} />
        </div>
        {type === 'game' || type === 'book' ? (
          <Toggle on={item.owned} onClick={() => save({ owned: !item.owned })} activeClass="border-good/60 bg-good/10 text-good">
            <Library className="size-4" /> Owned
            {item.owned && <Check className="size-3.5" />}
          </Toggle>
        ) : (
          <AvailabilityBadge item={item} />
        )}
      </div>

      <Segmented
        label="Status"
        value={shownProgress}
        options={progressOptions}
        aside={<ArchiveButton item={item} save={save} />}
        numberKeys
        onChange={setProgress}
      />
      <AgainLine item={item} plexSyncActive={plexSyncActive} sourceName={plexWatch.name} save={save} />
      {type === 'game' && played.source && played.minutes != null && (
        <p className="-mt-2 text-xs text-muted">
          {gameSourceName(played.source)}:{' '}
          <span className="font-mono text-fg">
            {played.minutes < 60 ? `${played.minutes} min` : `${(played.minutes / 60).toFixed(1)} h`}
          </span>{' '}
          played
          {played.lastPlayed &&
            `, last played ${new Date(played.lastPlayed).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`}
          {played.source === 'gog' && played.minutes === 0 && ' (GOG counts only time played through GOG Galaxy)'}
        </p>
      )}

      {type === 'game' && onBothStores(item) && (
        <Segmented
          label="Track from"
          fit
          value={played.source ?? 'steam'}
          options={[
            { value: 'steam', label: 'Steam' },
            { value: 'gog', label: 'GOG' },
          ]}
          onChange={(v) => void save({ gameSource: v })}
        />
      )}

      {trackOptions.length > 1 && (
        <Segmented
          label="Track from"
          fit
          value={trackValue}
          options={trackOptions}
          onChange={(v) => void save(v === 'jellyfin' ? { watchSource: 'jellyfin' } : { watchSource: 'plex', plexServer: v.slice(5) })}
        />
      )}

      {type === 'movie' && (
        <MovieProgressSection
          item={item}
          watch={plexWatch.data}
          loading={plexWatch.isFetching}
          error={plexWatch.error}
          onRefresh={() => void plexWatch.refetch()}
          sourceName={plexWatch.name}
          save={save}
        />
      )}

      {type === 'tv' && (
        <NextUp item={item} ep={markable()} synced={plexSyncActive} mark={markNext} watch={plexWatch.data} sourceName={plexWatch.name} />
      )}
      {asking && (
        <ConfirmDialog
          title={`Mark ${asking.left === 1 ? '1 episode' : `${asking.left} episodes`} watched?`}
          confirmLabel="Mark watched"
          onConfirm={() => {
            apply(asking.progress, asking.marks, asking.left)
            setAsking(null)
          }}
          // Already at this status: there's no status-only change to make.
          other={
            asking.progress === item.progress
              ? undefined
              : {
                  label: 'Only change the status',
                  onClick: () => {
                    apply(asking.progress, null, 0)
                    setAsking(null)
                  },
                }
          }
          onClose={() => setAsking(null)}
        >
          {statusLabel(asking.progress, type)} marks every aired episode watched, including{' '}
          {asking.left === 1 ? 'the one' : `the ${asking.left}`} you haven’t ticked
          {plexSyncActive ? `. ${plexWatch.name} keeps tracking what you watch next` : ''}.
        </ConfirmDialog>
      )}

      {type === 'tv' && (
        <TvProgressSection
          item={item}
          seasons={seasons}
          watch={plexWatch.data}
          loading={plexWatch.isFetching}
          error={plexWatch.error}
          onRefresh={() => void plexWatch.refetch()}
          sourceName={plexWatch.name}
          save={save}
        />
      )}
    </section>
  )
}

/** The rest of your tracking: rating, priority and notes. Below the overview on the title page. */
export function TrackingDetails({ item }: { item: UserItem }) {
  const { save, update, pending, error, retry } = useSaver(item)
  return (
    <section className="space-y-4 rounded-lg border border-line bg-surface p-4">
      <div className="flex items-center gap-3">
        <h2 className="text-lg font-semibold tracking-tight text-fg">Your take</h2>
        <SaveState pending={pending} error={error} onRetry={retry} />
      </div>
      <div className="space-y-1.5">
        <p className={labelClass}>Rating</p>
        <div className="flex flex-wrap gap-2">
          <Toggle
            on={item.verdict === 'liked'}
            onClick={() => save({ verdict: item.verdict === 'liked' ? null : 'liked' })}
            activeClass="border-good/60 bg-good/10 text-good"
          >
            <ThumbsUp className="size-4" /> Liked it
          </Toggle>
          <Toggle
            on={item.verdict === 'disliked'}
            onClick={() => save({ verdict: item.verdict === 'disliked' ? null : 'disliked' })}
            activeClass="border-bad/60 bg-bad/10 text-bad"
          >
            <ThumbsDown className="size-4" /> Didn’t like it
          </Toggle>
          <Toggle
            on={item.favourite}
            onClick={() => save({ favourite: !item.favourite })}
            activeClass="border-accent/70 bg-accent/10 text-accent-ink"
          >
            <Star className={clsx('size-4', item.favourite && 'fill-current')} /> All-time favourite
          </Toggle>
        </div>
      </div>

      <PriorityScale value={item.priority ?? 'none'} onChange={(p) => save({ priority: p === 'none' ? null : p })} />

      <Notes key={item.id} initial={item.notes ?? ''} onSave={(notes) => update(item, { notes })} />
    </section>
  )
}

const AGAIN: Record<MediaType, { button: string; doing: string }> = {
  movie: { button: 'Watch again', doing: 'Rewatching' },
  tv: { button: 'Watch again', doing: 'Rewatching' },
  game: { button: 'Play again', doing: 'Replaying' },
  book: { button: 'Read again', doing: 'Rereading' },
}
const ORD = ['', 'first', 'second', 'third', 'fourth', 'fifth']
const ordinal = (n: number) => ORD[n] ?? `${n}th`
const monthYear = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })

/**
 * Times through, and Start again: a finished title can be watched / played / read again without losing that it was
 * finished, and when. Its finish date moves to past_completions, it goes back to in progress from the start (shows:
 * back to before episode 1), and Plex / Jellyfin stops updating it, since it would mark it finished again straight away.
 */
function AgainLine({
  item,
  plexSyncActive,
  sourceName,
  save,
}: {
  item: UserItem
  plexSyncActive: boolean
  sourceName: string
  save: (patch: ItemPatch, onSaved?: () => void) => Promise<boolean>
}) {
  const type = item.title.mediaType
  const past = item.pastCompletions ?? []
  const finished = item.progress === 'completed'
  const finishes = [...past, ...(finished && item.completedAt ? [item.completedAt] : [])]
  const words = AGAIN[type]

  const again = () => {
    const before = {
      progress: item.progress,
      pastCompletions: past,
      tvProgress: item.tvProgress ?? null,
      episodeOverrides: item.episodeOverrides ?? {},
      plexSync: item.plexSync ?? true,
      dates: datesOf(item),
    }
    const now = new Date().toISOString()
    // Finished with no date recorded (older entries, imports): the last change is the best guess, so it still counts.
    const lastFinish = item.completedAt ?? item.updatedAt ?? now
    void save(
      {
        progress: 'in_progress',
        pastCompletions: [...past, lastFinish],
        ...(type === 'tv' && { tvProgress: null, episodeOverrides: {} }),
        ...(plexSyncActive && { plexSync: false }),
        dates: { startedAt: now, completedAt: null, stalledAt: null },
      },
      () =>
        toast({
          message: `${words.doing} “${item.title.title}”${plexSyncActive ? `. ${sourceName} won’t update it until you turn its sync back on` : ''}.`,
          key: item.id,
          duration: 10_000,
          action: { label: 'Undo', onClick: () => void save(before) },
        }),
    )
  }

  if (!finished && !past.length) return null
  return (
    <p className="-mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
      {past.length > 0 && !finished && (
        <span>
          <span className="text-fg">{words.doing}</span>, {ordinal(past.length + 1)} time through
        </span>
      )}
      {finishes.length > 0 && (
        <span>
          {finishes.length === 1 ? 'Finished' : `Finished ${finishes.length} times`}: {finishes.map(monthYear).join(', ')}
        </span>
      )}
      {finished && (
        <button type="button" onClick={again} className="hit flex items-center gap-1 font-medium text-accent-ink hover:underline">
          <RotateCcw className="size-3.5" aria-hidden="true" /> {words.button}
        </button>
      )}
    </p>
  )
}
