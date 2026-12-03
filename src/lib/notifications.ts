// Inbox notifications written by the `daily` job (docs/SPEC.md → Notifications).
import { useEffect } from 'react'
import { useIsRestoring, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useAuth } from './auth'
import { supabase } from './supabase'

export interface Notification {
  id: string
  titleId: string | null
  kind: 'release_day' | 'week_before' | 'date_changed' | 'announced' | 'available' | 'price_low' | 'price_deal' | string
  message: string
  createdAt: string
  readAt: string | null
  /** Cleared from the bell: hidden there, still stored (the daily job reads it to alert about each thing once). */
  clearedAt: string | null
}

const key = (userId: string | undefined) => ['notifications', userId]

/** Read notices leave the bell by themselves this long after you read them (they move to Cleared). */
export const READ_KEPT_MS = 30 * 86_400_000

/** In the bell: not cleared, and not read more than 30 days ago. Everything else is in Cleared. */
export const inBell = (n: Notification, now = Date.now()) => !n.clearedAt && !(n.readAt && now - Date.parse(n.readAt) > READ_KEPT_MS)

type Row = Record<string, unknown>
// "Seed" rows only mark what was already true when alerts were switched on; they aren't news.
const isSeed = (n: Row) => !!(n.payload as { seed?: boolean } | null)?.seed
const toNotification = (n: Row): Notification => ({
  id: n.id as string,
  titleId: n.title_id as string | null,
  kind: n.kind as string,
  message: n.message as string,
  createdAt: n.created_at as string,
  readAt: n.read_at as string | null,
  clearedAt: n.cleared_at as string | null,
})
const columns = 'id, title_id, kind, message, created_at, read_at, cleared_at, payload'

async function latest(onlyUncleared: boolean): Promise<Notification[]> {
  let q = supabase!.from('notifications').select(columns)
  if (onlyUncleared) q = q.is('cleared_at', null)
  const { data, error } = await q.order('created_at', { ascending: false }).limit(60)
  if (error) throw error
  return ((data ?? []) as Row[])
    .filter((n) => !isSeed(n))
    .slice(0, 50)
    .map(toNotification)
}

/** The newest notifications, cleared or not (Home's "New for you" reads them as a record of what happened). */
export function useNotifications() {
  const { user } = useAuth()
  return useQuery({
    queryKey: key(user?.id),
    enabled: !!user && !!supabase,
    refetchInterval: 15 * 60_000,
    queryFn: () => latest(false),
  })
}

/**
 * The bell's inbox: the newest notifications you haven't cleared. Its own query, so a run of cleared ones can't push
 * older uncleared ones out of the newest 50.
 */
export function useInbox() {
  const { user } = useAuth()
  return useQuery({
    queryKey: [...key(user?.id), 'inbox'],
    enabled: !!user && !!supabase,
    refetchInterval: 15 * 60_000,
    queryFn: () => latest(true),
  })
}

/** Changes the loaded copies of notifications at once (both lists, not the Cleared pages), before the save lands. */
function patchLoaded(queryClient: QueryClient, userId: string | undefined, change: (n: Notification) => Notification) {
  queryClient.setQueriesData<unknown>({ queryKey: key(userId) }, (data: unknown) =>
    Array.isArray(data) ? (data as Notification[]).map(change) : data,
  )
}

/** Marks the given notifications (or all unread) as read. */
export function useMarkRead() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (ids?: string[]) => {
      const now = new Date().toISOString()
      let q = supabase!.from('notifications').update({ read_at: now }).is('read_at', null)
      if (ids) q = q.in('id', ids)
      const { error } = await q
      if (error) throw error
      return now
    },
    onMutate: (ids) => {
      const now = new Date().toISOString()
      patchLoaded(queryClient, user?.id, (n) => (!n.readAt && (!ids || ids.includes(n.id)) ? { ...n, readAt: now } : n))
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key(user?.id) }),
  })
}

/**
 * Clears notifications from the bell (or, with `restore`, brings them back: Undo). They're hidden, not deleted, so
 * the daily job still knows what it already said.
 */
export function useClearNotifications() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ ids, restore = false }: { ids: string[]; restore?: boolean }) => {
      const { error } = await supabase!
        .from('notifications')
        .update({ cleared_at: restore ? null : new Date().toISOString() })
        .in('id', ids)
      if (error) throw error
    },
    onMutate: ({ ids, restore = false }) => {
      const now = new Date().toISOString()
      patchLoaded(queryClient, user?.id, (n) => (ids.includes(n.id) ? { ...n, clearedAt: restore ? null : now } : n))
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key(user?.id) }),
  })
}

/**
 * The bell's Cleared list, newest first: what you cleared, and read notices that left after 30 days. `limit` grows
 * 10 at a time ("Show 10 more"); `more` says whether there's anything past it.
 */
export function useClearedNotifications(limit: number, enabled: boolean) {
  const { user } = useAuth()
  return useQuery({
    queryKey: [...key(user?.id), 'cleared', limit],
    enabled: enabled && !!user && !!supabase,
    // Keeps the list on screen while the next 10 load, instead of flashing empty.
    placeholderData: (previous) => previous,
    queryFn: async (): Promise<{ list: Notification[]; more: boolean }> => {
      const faded = new Date(Date.now() - READ_KEPT_MS).toISOString()
      const { data, error } = await supabase!
        .from('notifications')
        .select(columns)
        .or(`cleared_at.not.is.null,read_at.lt.${faded}`)
        .order('created_at', { ascending: false })
        .limit(limit + 1)
      if (error) throw error
      const rows = (data ?? []) as Row[]
      return {
        list: rows
          .slice(0, limit)
          .filter((n) => !isSeed(n))
          .map(toNotification),
        more: rows.length > limit,
      }
    },
  })
}

/** Puts a cleared notice back in the bell. One that left after 30 days counts as read again today. */
export function useRestoreNotification() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (n: Notification) => {
      const faded = !inBell({ ...n, clearedAt: null })
      const { error } = await supabase!
        .from('notifications')
        .update({ cleared_at: null, ...(faded && { read_at: new Date().toISOString() }) })
        .eq('id', n.id)
      if (error) throw error
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key(user?.id) }),
  })
}

/** A zone no person sets: UTC and its aliases, and the fixed-offset Etc/GMT±N zones. */
export const isMachineZone = (tz: string) => /^(UTC|GMT|UCT|Universal|Zulu|Etc\/.*)$/i.test(tz)

/** Saves the browser's time zone to the profile, so the daily job's "out today" follows the user's day. */
export function useTimezoneSync() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  // Wait for the copy kept on the device, which holds the saved zone.
  const restoring = useIsRestoring()
  useEffect(() => {
    if (!user || !supabase || restoring) return
    let tz: string | undefined
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    } catch {
      return
    }
    // "UTC" / "Etc/…" is what servers, cloud machines and test browsers report, not where a person lives. Saving it
    // would move release-day alerts to UTC's day (a day early in the Americas each evening), so it never replaces a
    // real zone; with none saved, the daily job falls back to the profile's region instead.
    if (!tz || isMachineZone(tz)) return
    // Already saved (the profile kept on the device says so): nothing to send.
    const saved = queryClient.getQueryData<{ timezone?: string | null }>(['profile', user.id])
    if (saved?.timezone === tz) return
    // One write, only when it differs (or none is saved yet).
    void supabase
      .from('profiles')
      .update({ timezone: tz })
      .eq('user_id', user.id)
      .or(`timezone.is.null,timezone.neq."${tz}"`)
      .then(() => queryClient.invalidateQueries({ queryKey: ['profile', user.id] })) // Settings shows the saved zone
  }, [user, queryClient, restoring])
}
