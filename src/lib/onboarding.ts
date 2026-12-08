// The user setup guide's progress (docs/ONBOARDING-USER.md), saved on the account so it resumes on any device.
import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { MediaType } from '../types'
import { useAuth } from './auth'
import { supabase } from './supabase'
import { useItems } from './library'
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
    enabled: !!user && !!supabase,
    staleTime: Infinity,
    queryFn: async () => {
      const { data, error } = await supabase!.from('profiles').select('onboarding').eq('user_id', user!.id).maybeSingle()
      if (error) return { available: false, data: null }
      const o = data?.onboarding as Partial<Onboarding> | null
      return { available: true, data: o ? { ...freshOnboarding(), ...o } : null }
    },
  })
}

/** Saves a change to the progress (shown at once; written in the background). */
export function useSaveOnboarding() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return async (patch: Partial<Onboarding>) => {
    const key = ['onboarding', user?.id]
    const before = queryClient.getQueryData<{ available: boolean; data: Onboarding | null }>(key)
    const next = { ...freshOnboarding(), ...before?.data, ...patch }
    queryClient.setQueryData(key, { available: true, data: next })
    const { error } = await supabase!.from('profiles').update({ onboarding: next }).eq('user_id', user!.id)
    if (error) {
      queryClient.setQueryData(key, before)
      throw error
    }
  }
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
  const { allItems, isSample, isLoading } = useItems()
  const done = useRef(false)
  useEffect(() => {
    if (done.current || !user || isSample || isLoading || !progress?.available || progress.data || mustChange !== false) return
    if (NO_REDIRECT.includes(pathname) || pathname.startsWith('/join/')) return
    if (allItems.length > 0) return
    done.current = true
    navigate('/welcome', { replace: true })
  }, [user, isSample, isLoading, progress, mustChange, pathname, allItems.length, navigate])
}
