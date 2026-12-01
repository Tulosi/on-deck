// GOG link (by public profile username; GOG has no sign-in for other apps) and the ownership check.
import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from './auth'
import { functionError, libraryKey } from './library'
import { supabase } from './supabase'
import type { OwnedResult } from './steam'

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase!.functions.invoke('gog', { body })
  if (error) throw await functionError(error)
  return data as T
}

/** Checks the GOG profile can be read and links it. Accepts a username or a gog.com/u/… profile link. */
export const linkGog = (username: string) => call<{ linked: true; username: string; games: number }>({ action: 'link', username })

export const unlinkGog = () => call<{ linked: false }>({ action: 'unlink' })

/** Marks games on the user's GOG profile as In your library and records play time (never ones changed by hand). */
export const checkGogOwned = (titleIds?: string[]) => call<OwnedResult>({ action: 'owned', ...(titleIds ? { titleIds } : {}) })

const ownershipStarted = new Set<string>()

/** Once per app load: picks up games bought or played on GOG since last time. Mount once (AppShell). */
export function useGogOwnershipCheck() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  useEffect(() => {
    if (!user || !supabase || ownershipStarted.has(user.id)) return
    ownershipStarted.add(user.id)
    checkGogOwned()
      .then((r) =>
        // The profile carries the new sync time shown in Settings.
        r.linked
          ? Promise.all([
              queryClient.invalidateQueries({ queryKey: libraryKey(user.id) }),
              queryClient.invalidateQueries({ queryKey: ['profile', user.id] }),
            ])
          : undefined,
      )
      .catch(() => undefined)
  }, [user, queryClient])
}

/**
 * Opens the game in the GOG Galaxy desktop app (its page there, where Play is: GOG has no link that starts a game
 * directly). Offered only with a mouse (a computer, where Galaxy is installed), like Steam's Launch.
 */
export function gogLaunch(productId: number) {
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return undefined
  return { label: 'Open in GOG Galaxy', short: 'GOG Galaxy', href: `goggalaxy://openGameView/${productId}` }
}
