// The user setup guide's progress (docs/ONBOARDING-USER.md), saved on the account so it resumes on any device.
import { useCallback, useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { MediaType } from '../types'
import { useAuth } from './auth'
import { data } from './data'
import { useItems } from './library'
import { useRole } from './roles'
import { readSetupProgress } from './setupSteps'
import { isSelfHosted } from './supabase'
import { useMustChangePassword } from '../components/NewPasswordGate'

export type GuideStep = 'types' | 'watch' | 'library' | 'picks' | 'notify' | 'done'

export interface Onboarding {
  /** What the person tracks: only shapes which steps the guide shows. */
  types: MediaType[]
  step: GuideStep
  skipped: GuideStep[]
  finishedAt: string | null
  dismissedAt: string | null
  /** Titles added per source from Bring your library (plex, steam, letterboxd…). */
  imported: Record<string, number>
}

export const ALL_TYPES: MediaType[] = ['movie', 'tv', 'game', 'book']

export const freshOnboarding = (): Onboarding => ({
  types: ALL_TYPES,
  step: 'types',
  skipped: [],
  finishedAt: null,
  dismissedAt: null,
  imported: {},
})

/**
 * The guide's steps for what they track: Where you watch only for movies or TV; Add a few things only while the
 * library is empty (`picks`).
 */
export function stepsFor(types: MediaType[], picks = false): GuideStep[] {
  const watch = types.includes('movie') || types.includes('tv')
  return ['types', ...(watch ? (['watch'] as const) : []), 'library', ...(picks ? (['picks'] as const) : []), 'notify', 'done']
}

/**
 * The saved progress. `available` is false before the migration (or offline), so nothing depends on it then;
 * `data` is null when the guide hasn't started.
 */
export function useOnboarding() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['onboarding', user?.id],
    enabled: !!user && !!data,
    // Read again now and then, so progress made on another device turns up here.
    staleTime: 5 * 60_000,
    queryFn: async () => {
      let row: Record<string, unknown> | null
      try {
        row = await data!.profile.read(user!.id, 'onboarding')
      } catch {
        return { available: false, data: null }
      }
      const o = row?.onboarding as Partial<Onboarding> | null
      return { available: true, data: o ? { ...freshOnboarding(), ...o } : null }
    },
  })
}

// Saves go one at a time, each written from what's shown at that moment, so two quick changes (a step and an import
// count) can't land out of order and undo each other.
let writes: Promise<unknown> = Promise.resolve()

/** Saves a change to the progress (shown at once; written in the background, in order). */
export function useSaveOnboarding() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const userId = user?.id
  return useCallback(
    async (patch: Partial<Onboarding>) => {
      const key = ['onboarding', userId]
      const shown = queryClient.getQueryData<{ available: boolean; data: Onboarding | null }>(key)
      queryClient.setQueryData(key, { available: true, data: { ...freshOnboarding(), ...shown?.data, ...patch } })
      const write = writes.then(async () => {
        const latest = queryClient.getQueryData<{ available: boolean; data: Onboarding | null }>(key)?.data
        await data!.profile.update(userId!, { onboarding: latest })
      })
      writes = write.catch(() => undefined)
      try {
        await write
      } catch (err) {
        // Not saved: show what the account really has (not a guess at what it had before).
        await queryClient.invalidateQueries({ queryKey: key })
        throw err
      }
    },
    [queryClient, userId],
  )
}

/** Whether the Home card offering to finish the guide should show. */
export const unfinished = (o: Onboarding | null | undefined) => !!o && !o.finishedAt && !o.dismissedAt

const NO_REDIRECT = ['/welcome', '/login', '/reset-password', '/admin/setup']

/**
 * A new account opens on the guide once: signed in, nothing in the library, and the guide never started. Existing
 * accounts (anything in the library) never see it unprompted.
 */
export function useOnboardingRedirect() {
  const { user } = useAuth()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { data: progress } = useOnboarding()
  const { data: mustChange } = useMustChangePassword()
  const { allItems, isSample, isLoading, error, fresh } = useItems()
  const { role, loading: roleLoading } = useRole()
  // Once per account per visit (signing in as someone else in the same tab counts again).
  const done = useRef<string | null>(null)
  useEffect(() => {
    if (!user || done.current === user.id || isSample || isLoading || !progress?.available || progress.data || mustChange !== false) return
    // Only a library the server says is empty: one that failed to load (or is a copy kept on this device) isn't.
    if (error || !fresh) return
    if (NO_REDIRECT.includes(pathname) || pathname.startsWith('/join/')) return
    if (allItems.length > 0) return
    // A new self-hosted install's owner sets up the server's keys first (once), then their own library.
    if (isSelfHosted && (roleLoading || (role === 'owner' && !readSetupProgress().finishedAt))) {
      if (roleLoading) return
      done.current = user.id
      navigate('/admin/setup?first=1', { replace: true })
      return
    }
    done.current = user.id
    navigate('/welcome', { replace: true })
  }, [user, isSample, isLoading, error, fresh, progress, mustChange, pathname, allItems.length, navigate, role, roleLoading])
}
