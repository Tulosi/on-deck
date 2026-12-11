// Read-only share links (table `share_links`; the public page is /s/:token, read via get_shared_list()).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from './auth'
import { supabase } from './supabase'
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

/** Your active (not turned off) links. */
export function useShareLinks() {
  const { user } = useAuth()
  return useQuery({
    queryKey: key(user?.id),
    enabled: !!user && !!supabase,
    queryFn: async (): Promise<ShareLink[]> => {
      const { data, error } = await supabase!
        .from('share_links')
        .select('id, token, media_type, collection_id, view, expires_at, created_at')
        .is('revoked_at', null)
        .order('created_at', { ascending: false })
      if (error) throw error
      return (data ?? []).map((r) => ({
        id: r.id as string,
        token: r.token as string,
        mediaType: (r.media_type as MediaType | null) ?? null,
        collectionId: (r.collection_id as string | null) ?? null,
        view: (r.view as string | null) ?? null,
        expiresAt: (r.expires_at as string | null) ?? null,
        createdAt: r.created_at as string,
      }))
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
        const { error } = await supabase!.from('share_links').update({ expires_at: null }).eq('id', existing.id)
        if (error) throw error
        return { ...existing, expiresAt: null }
      }
      const { data, error } = await supabase!
        .from('share_links')
        .insert({ media_type: scope.mediaType ?? null, collection_id: scope.collectionId ?? null, view: scope.view ?? null })
        .select('id, token, media_type, collection_id, view, expires_at, created_at')
        .single()
      if (error) throw error
      return {
        id: data.id,
        token: data.token,
        mediaType: data.media_type ?? null,
        collectionId: data.collection_id ?? null,
        view: data.view ?? null,
        expiresAt: data.expires_at ?? null,
        createdAt: data.created_at,
      }
    },
    onSettled: refresh,
  })

  /** Turns a link off for good (anyone opening it sees "This link doesn't work"). */
  const revoke = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase!.from('share_links').update({ revoked_at: new Date().toISOString() }).eq('id', id)
      if (error) throw error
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
        const { error } = await supabase!.from('share_links').update({ revoked_at: new Date().toISOString() }).eq('id', id)
        if (error) throw error
        await refresh()
      },
      restore: () => void refresh(),
      failMessage: `Couldn’t turn off the link to “${label}”. It still works.`,
    })

  /** Sets when a link stops working (null = never). Renewing an expired link is the same as picking a new time. */
  const setExpiry = useMutation({
    mutationFn: async ({ id, days }: { id: string; days: number | null }) => {
      const expires_at = days ? new Date(Date.now() + days * 86_400_000).toISOString() : null
      const { error } = await supabase!.from('share_links').update({ expires_at }).eq('id', id)
      if (error) throw error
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
