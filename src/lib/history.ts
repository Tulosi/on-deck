// History: what happened to each title and when (history_entries). The database logs status changes itself
// (see the log_history trigger); this module reads the log, adds earlier times by hand, and edits or removes entries.
// Shown on title pages (History card) and across the library on the Logbook page.
import { useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from './auth'
import { supabase } from './supabase'
import { libraryKey, useItems, useUpdateItem } from './library'
import { statusLabel } from './statusLabels'
import type { HistoryEntry, MediaType, UserItem } from '../types'

export const historyKey = (userId: string | undefined) => ['history', userId]

interface Row {
  id: string
  item_id: string
  kind: HistoryEntry['kind']
  at: string
  verdict: HistoryEntry['verdict'] | null
  favourite: boolean
  rated_at: string | null
  note: string | null
  detail: HistoryEntry['detail'] | null
  source: HistoryEntry['source']
}

const toEntry = (r: Row): HistoryEntry => ({
  id: r.id,
  itemId: r.item_id,
  kind: r.kind,
  at: r.at,
  verdict: r.verdict ?? undefined,
  favourite: r.favourite,
  ratedAt: r.rated_at ?? undefined,
  note: r.note ?? undefined,
  detail: r.detail ?? {},
  source: r.source,
})

/**
 * Signed out (the sample) there's no log: one is made from each title's dates, the way the database backfilled
 * real libraries.
 */
export function entriesFromItem(item: UserItem): HistoryEntry[] {
  const out: HistoryEntry[] = []
  const e = (kind: HistoryEntry['kind'], at: string | undefined, extra: Partial<HistoryEntry> = {}) => {
    if (at) out.push({ id: `${item.id}:${kind}:${at}`, itemId: item.id, kind, at, favourite: false, detail: {}, source: 'app', ...extra })
  }
  for (const d of item.pastCompletions ?? []) e('finished', d)
  // A rating given before it's finished belongs to the time through still going.
  const ongoing = item.progress !== 'completed' && item.progress !== 'wanted'
  e('started', item.startedAt, ongoing ? { verdict: item.verdict, favourite: !!item.favourite } : {})
  if (item.progress === 'completed') e('finished', item.completedAt, { verdict: item.verdict, favourite: item.favourite })
  if (item.progress === 'stalled') e('stalled', item.stalledAt, { detail: item.reading?.on ? { page: item.reading.page } : {} })
  if (item.progress === 'dropped') e('dropped', item.lastActivityAt ?? item.updatedAt)
  if (item.progress === 'caught_up')
    e('caught_up', item.lastActivityAt ?? item.updatedAt, { detail: item.tvProgress ? { season: item.tvProgress.season } : {} })
  return out.sort((a, b) => b.at.localeCompare(a.at))
}

/**
 * Changes made to the sample's log. The sample's log is made from its titles' dates, so changes sit on top of it
 * (added entries, edits by id, removals) and last until the page reloads, like other changes to the sample.
 */
type SampleEdits = { added: HistoryEntry[]; patched: Record<string, Partial<HistoryEntry>>; removed: string[] }
let sampleEdits: SampleEdits = { added: [], patched: {}, removed: [] }
const sampleListeners = new Set<() => void>()
const setSampleEdits = (change: (s: SampleEdits) => SampleEdits) => {
  sampleEdits = change(sampleEdits)
  sampleListeners.forEach((l) => l())
}
const subscribeSample = (l: () => void) => {
  sampleListeners.add(l)
  return () => sampleListeners.delete(l)
}

/** The whole log, newest first. One read, shared by every title page and the Logbook. */
export function useHistoryLog() {
  const { user, loading } = useAuth()
  const { allItems, isSample } = useItems()
  const query = useQuery({
    queryKey: historyKey(user?.id),
    enabled: !loading && !!user && !!supabase,
    queryFn: async () => {
      const { data, error } = await supabase!
        .from('history_entries')
        .select('id, item_id, kind, at, verdict, favourite, rated_at, note, detail, source')
        .order('at', { ascending: false })
      if (error) throw error
      return (data as Row[]).map(toEntry)
    },
  })
  const edits = useSyncExternalStore(subscribeSample, () => sampleEdits)
  if (isSample) {
    const entries = [
      ...allItems
        .flatMap(entriesFromItem)
        .filter((e) => !edits.removed.includes(e.id))
        .map((e) => ({ ...e, ...edits.patched[e.id] })),
      ...edits.added.filter((e) => !edits.removed.includes(e.id)).map((e) => ({ ...e, ...edits.patched[e.id] })),
    ]
    return { entries: entries.sort((a, b) => b.at.localeCompare(a.at)), isLoading: false }
  }
  return { entries: query.data ?? [], isLoading: query.isLoading }
}

/** One title's entries, newest first. */
export function useItemHistory(itemId: string) {
  const { entries, isLoading } = useHistoryLog()
  return { entries: entries.filter((e) => e.itemId === itemId), isLoading }
}

/** A time through: when it started and how it ended (or that it's still going), newest first. */
export interface Run {
  start?: HistoryEntry
  end?: HistoryEntry
  /** The title's current time through. */
  current: boolean
}

/**
 * Groups one title's entries into times through. A run ends at a finish or a drop; a start opens the next one.
 * Stalls and "caught up" are steps inside a run (the latest is shown as where it got to).
 */
export function runsOf(entries: HistoryEntry[], item: UserItem): Run[] {
  const asc = [...entries].sort((a, b) => a.at.localeCompare(b.at))
  const runs: Run[] = []
  let open: Run | null = null
  for (const e of asc) {
    if (e.kind === 'started') {
      if (open) runs.push(open)
      open = { start: e, current: false }
    } else if (e.kind === 'finished' || e.kind === 'dropped') {
      runs.push({ ...(open ?? {}), end: e, current: false })
      open = null
    } else {
      // stalled / caught up: where this run got to, so far
      open = { ...(open ?? { current: false }), end: e }
    }
  }
  if (open) runs.push(open)
  const out = runs.reverse()
  // The newest run is the current one unless the title is finished or dropped (or not started).
  if (out[0] && item.progress !== 'wanted' && !(out[0].end && (out[0].end.kind === 'finished' || out[0].end.kind === 'dropped')))
    out[0].current = true
  return out
}

/** Past tense for a finish, per type: Watched / Beat / Read. */
export const FINISHED_WORD: Record<MediaType, string> = { movie: 'Watched', tv: 'Watched', game: 'Beat', book: 'Read' }
export const DOING_WORD: Record<MediaType, string> = { movie: 'Watching', tv: 'Watching', game: 'Playing', book: 'Reading' }

/** "Beat", "Stalled at page 180", "Caught up on season 2", "Started". */
export function entryLabel(e: HistoryEntry, type: MediaType): string {
  switch (e.kind) {
    case 'finished':
      return FINISHED_WORD[type]
    case 'started':
      return 'Started'
    case 'stalled':
      return e.detail.page ? `Stalled at page ${e.detail.page}` : 'Stalled'
    case 'dropped':
      return 'Dropped'
    case 'caught_up':
      // Shows say which season; anything else uses its status's own name (Early Access games: "Waiting for 1.0").
      return type === 'tv' && e.detail.season ? `Caught up on season ${e.detail.season}` : statusLabel('caught_up', type)
  }
}

export interface EntryInput {
  kind: HistoryEntry['kind']
  at: string
  verdict?: HistoryEntry['verdict'] | null
  favourite?: boolean
  note?: string | null
}

/**
 * Add, change and remove entries. Finishes also keep the title's list of earlier finish dates (past_completions,
 * which Stats and the poster's "Rewatching" use) in step.
 */
export function useHistoryActions(item: UserItem) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const update = useUpdateItem()
  const key = historyKey(user?.id)
  const refresh = () => queryClient.invalidateQueries({ queryKey: key })

  /** Earlier finishes besides the current one, oldest first, after `change`. */
  const syncPast = async (change: (dates: string[]) => string[]) => {
    const current = queryClient.getQueryData<UserItem[]>(libraryKey(user?.id))?.find((i) => i.id === item.id) ?? item
    const next = change([...(current.pastCompletions ?? [])]).sort()
    await update(current, { pastCompletions: next })
  }
  const isCurrentFinish = (at: string) => item.progress === 'completed' && !!item.completedAt && item.completedAt === at

  return {
    async add(input: EntryInput) {
      if (!user) {
        const entry: HistoryEntry = {
          id: `sample:${crypto.randomUUID()}`,
          itemId: item.id,
          kind: input.kind,
          at: input.at,
          verdict: input.verdict ?? undefined,
          favourite: input.favourite ?? false,
          note: input.note?.trim() || undefined,
          detail: {},
          source: 'manual',
        }
        setSampleEdits((s) => ({ ...s, added: [...s.added, entry] }))
        return
      }
      const { error } = await supabase!.from('history_entries').insert({
        item_id: item.id,
        kind: input.kind,
        at: input.at,
        verdict: input.verdict ?? null,
        favourite: input.favourite ?? false,
        note: input.note?.trim() || null,
        source: 'manual',
      })
      if (error) throw error
      if (input.kind === 'finished') await syncPast((d) => [...d, input.at])
      await refresh()
    },
    async edit(entry: HistoryEntry, input: Partial<EntryInput>) {
      if (!user) {
        const patch: Partial<HistoryEntry> = {}
        if (input.at !== undefined) patch.at = input.at
        if (input.verdict !== undefined) patch.verdict = input.verdict ?? undefined
        if (input.favourite !== undefined) patch.favourite = input.favourite
        if (input.note !== undefined) patch.note = input.note?.trim() || undefined
        setSampleEdits((s) => ({ ...s, patched: { ...s.patched, [entry.id]: { ...s.patched[entry.id], ...patch } } }))
        if (isCurrentFinish(entry.at) && (input.verdict !== undefined || input.favourite !== undefined))
          await update(item, {
            ...(input.verdict !== undefined && { verdict: input.verdict }),
            ...(input.favourite !== undefined && { favourite: input.favourite }),
          })
        return
      }
      const patch: Record<string, unknown> = {}
      if (input.at !== undefined) patch.at = input.at
      if (input.verdict !== undefined) patch.verdict = input.verdict
      if (input.favourite !== undefined) patch.favourite = input.favourite
      if (input.note !== undefined) patch.note = input.note?.trim() || null
      const { error } = await supabase!.from('history_entries').update(patch).eq('id', entry.id)
      if (error) throw error
      // The latest finish's rating is the title's rating ("Your take"): keep the two the same.
      if (
        isCurrentFinish(entry.at) &&
        ((input.verdict !== undefined && input.verdict !== (item.verdict ?? null)) ||
          (input.favourite !== undefined && input.favourite !== !!item.favourite))
      )
        await update(item, {
          ...(input.verdict !== undefined && { verdict: input.verdict }),
          ...(input.favourite !== undefined && { favourite: input.favourite }),
        })
      if (entry.kind === 'finished' && input.at && input.at !== entry.at) {
        if (isCurrentFinish(entry.at))
          await update(item, { dates: { startedAt: item.startedAt ?? null, completedAt: input.at, stalledAt: null } })
        else await syncPast((d) => [...d.filter((x) => +new Date(x) !== +new Date(entry.at)), input.at!])
      }
      await refresh()
    },
    async remove(entry: HistoryEntry) {
      if (!user) {
        setSampleEdits((s) => ({ ...s, removed: [...s.removed, entry.id] }))
        return
      }
      const { error } = await supabase!.from('history_entries').delete().eq('id', entry.id)
      if (error) throw error
      if (entry.kind === 'finished' && !isCurrentFinish(entry.at))
        await syncPast((d) => d.filter((x) => +new Date(x) !== +new Date(entry.at)))
      await refresh()
    },
  }
}
