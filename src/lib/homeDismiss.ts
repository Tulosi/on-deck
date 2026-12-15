// Home: dismissing a card or poster from its row. Each dismissal remembers the reason the title was in the row (its
// "sig": last activity, the upcoming date, the sale price …). While that reason is unchanged the title stays off the
// row; anything new (you play or watch it, another episode is dated, the price drops) brings it back by itself.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from './auth'
import { data } from './data'
import { undoable } from './toast'
import type { UserItem } from '../types'

/** Home's rows that take a dismissal here ("New for you" and "Pick it back up?" keep their own). */
export type HomeRow = 'progress' | 'ready' | 'deals'

type Entry = { sig: string; at: string }
type Dismissed = Record<string, Entry>

const YEAR = 365 * 86_400_000
const prune = (d: Dismissed): Dismissed => {
  const cutoff = new Date(Date.now() - YEAR).toISOString()
  return Object.fromEntries(Object.entries(d).filter(([, e]) => e && typeof e.sig === 'string' && e.at > cutoff))
}
const keyOf = (row: HomeRow, item: UserItem) => `${row}:${item.id}`

/** Why a title is in Up next: your latest activity on it. Watching, playing or a status change moves it. */
export const progressSig = (item: UserItem) => item.lastActivityAt ?? item.updatedAt ?? ''

/**
 * `hidden(row, item, sig)`: dismissed from that row with the same reason. `loaded`: the saved dismissals are in. `dismiss(row, item, sig, rowName)`: off the
 * row now, with Undo; saved to the profile so it holds on every device. Signed out (sample library), it lasts until
 * the page reloads. Before the column exists (or offline), nothing is hidden and a dismissal says it couldn't save.
 */
export function useHomeDismissed() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const queryKey = ['home-dismissed', user?.id ?? null]
  const q = useQuery({
    queryKey,
    enabled: !!user && !!data,
    refetchOnWindowFocus: true,
    staleTime: 60_000,
    queryFn: async (): Promise<Dismissed> => {
      const row = await data!.profile.read(user!.id, 'home_dismissed')
      return (row?.home_dismissed as Dismissed | null) ?? {}
    },
  })
  const dismissed = q.data ?? {}
  const set = (fn: (d: Dismissed) => Dismissed) => queryClient.setQueryData<Dismissed>(queryKey, (d) => fn(d ?? {}))

  const hidden = (row: HomeRow, item: UserItem, sig: string) => dismissed[keyOf(row, item)]?.sig === sig

  const dismiss = (row: HomeRow, item: UserItem, sig: string, rowName: string) => {
    const k = keyOf(row, item)
    const entry = { sig, at: new Date().toISOString() }
    undoable({
      message: `${item.title.title} removed from ${rowName}`,
      key: `home:${k}`,
      hide: () => {
        void queryClient.cancelQueries({ queryKey })
        set((d) => ({ ...d, [k]: entry }))
      },
      commit: async () => {
        if (!user || !data) return
        // Merge into what's saved now, so a dismissal from another device (or one still waiting on its Undo) isn't lost.
        const row = await data.profile.read(user.id, 'home_dismissed')
        const next = prune({ ...((row?.home_dismissed as Dismissed | null) ?? {}), [k]: entry })
        await data.profile.update(user.id, { home_dismissed: next })
      },
      restore: () =>
        set((d) => {
          const { [k]: _, ...rest } = d
          return rest
        }),
    })
  }

  // Known yet? Until it is, the rows would draw dismissed titles and then drop them. Signed out there's nothing to
  // wait for; a failed read hides nothing rather than holding Home back.
  const loaded = !user || !data || q.data !== undefined || q.isError
  return { hidden, dismiss, loaded }
}
