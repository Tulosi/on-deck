// Read-only share links (table `share_links`; the public page is /s/:token, read via get_shared_list()).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from './auth'
import { data } from './data'
import type { ShareLinkRow } from './data/types'
import { undoable } from './toast'
import type { MediaType } from '../types'

export interface ShareLink {
  id: string
  token: string
  mediaType: MediaType | null
  collectionId: string | null
  /** The filters, group and sort the link was made from (a query string), or null for a plain list. */
  view: string | null
  createdAt: string
  /** When the link stops working (ISO), or null for never. */
  expiresAt: string | null
}

export const isExpired = (l: Pick<ShareLink, 'expiresAt'>) => !!l.expiresAt && Date.parse(l.expiresAt) <= Date.now()

export interface ShareScope {
  mediaType?: MediaType | null
  collectionId?: string | null
  view?: string | null
}

const key = (userId: string | undefined) => ['share-links', userId]

/** Full public URL for a token (works with the app's base path, e.g. /on-deck/). */
export const shareUrl = (token: string) => `${window.location.origin}${import.meta.env.BASE_URL}s/${token}`

const sameScope = (l: ShareLink, s: ShareScope) =>
  (l.mediaType ?? null) === (s.mediaType ?? null) &&
  (l.collectionId ?? null) === (s.collectionId ?? null) &&
  (l.view ?? null) === (s.view ?? null)

const toShareLink = (r: ShareLinkRow): ShareLink => ({
  id: r.id,
  token: r.token,
  mediaType: (r.media_type as MediaType | null) ?? null,
  collectionId: r.collection_id ?? null,
  view: r.view ?? null,
  expiresAt: r.expires_at ?? null,
  createdAt: r.created_at,
})

/** Your active (not turned off) links. */
export function useShareLinks() {
  const { user } = useAuth()
  return useQuery({
    queryKey: key(user?.id),
    enabled: !!user && !!data,
    queryFn: async (): Promise<ShareLink[]> => {
      return (await data!.shares.active()).map(toShareLink)
    },
  })
}

export function useShareActions() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const refresh = () => queryClient.invalidateQueries({ queryKey: key(user?.id) })

  /** Returns the existing active link for this scope, or makes one. */
  const getOrCreate = useMutation({
    mutationFn: async (scope: ShareScope): Promise<ShareLink> => {
      const existing = (queryClient.getQueryData<ShareLink[]>(key(user?.id)) ?? []).find((l) => sameScope(l, scope))
      if (existing) {
        // Sharing again brings an expired link back, at the same address.
        if (!isExpired(existing)) return existing
        await data!.shares.setExpiry(existing.id, null)
        return { ...existing, expiresAt: null }
      }
      return toShareLink(
        await data!.shares.create({
          mediaType: scope.mediaType ?? null,
          collectionId: scope.collectionId ?? null,
          view: scope.view ?? null,
        }),
      )
    },
    onSettled: refresh,
  })

  /** Turns a link off for good (anyone opening it sees "This link doesn't work"). */
  const revoke = useMutation({
    mutationFn: async (id: string) => {
      await data!.shares.revoke(id)
    },
    onMutate: (id) => queryClient.setQueryData<ShareLink[]>(key(user?.id), (l) => (l ?? []).filter((x) => x.id !== id)),
    onSettled: refresh,
  })

  /** Turn a link off with Undo: hidden now, turned off after a few seconds unless undone. */
  const revokeWithUndo = (id: string, label: string) =>
    undoable({
      message: `Turned off the link to “${label}”`,
      hide: () => queryClient.setQueryData<ShareLink[]>(key(user?.id), (l) => (l ?? []).filter((x) => x.id !== id)),
      commit: async () => {
        await data!.shares.revoke(id)
        await refresh()
      },
      restore: () => void refresh(),
      failMessage: `Couldn’t turn off the link to “${label}”. It still works.`,
    })

  /** Sets when a link stops working (null = never). Renewing an expired link is the same as picking a new time. */
  const setExpiry = useMutation({
    mutationFn: async ({ id, days }: { id: string; days: number | null }) => {
      const expires_at = days ? new Date(Date.now() + days * 86_400_000).toISOString() : null
      await data!.shares.setExpiry(id, expires_at)
    },
    onSettled: refresh,
  })

  return { getOrCreate, revoke, revokeWithUndo, setExpiry }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
