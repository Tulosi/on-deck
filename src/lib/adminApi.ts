// Calls to the `admin` function (Admin area). The function checks the caller's role for every action.
import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from './supabase'
import { useAuth } from './auth'
import { functionError } from './titleSources'

export type ServiceState = 'ok' | 'limited' | 'refused' | 'error' | 'unchecked' | 'off'

export interface AdminService {
  id: string
  name: string
  powers: string
  need: 'built_in' | 'needed' | 'optional'
  fields: { name: string; label: string; placeholder?: string }[]
  keyPage: string
  note?: string
  /** saved: in Admin · server: a server secret · built_in: TMDB's built-in key · none: not set up. */
  source: 'saved' | 'server' | 'built_in' | 'none'
  last4: string | null
  savedAt: string | null
  status: { state: ServiceState; message: string; checkedAt: string; expiresAt: string | null } | null
}

export interface CheckReply {
  state: ServiceState
  message: string
  saved?: boolean
}

export async function adminCall<T>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase!.functions.invoke('admin', { body: { action, ...body } })
  if (error) throw await functionError(error)
  return data as T
}

export function useServices() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['admin', 'services', user?.id],
    enabled: !!user && !!supabase,
    queryFn: () => adminCall<{ canSave: boolean; services: AdminService[] }>('services.list'),
  })
}

/** Re-reads the list after a change. */
export function useRefreshServices() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const id = user?.id
  return useCallback(() => queryClient.invalidateQueries({ queryKey: ['admin', 'services', id] }), [queryClient, id])
}

// ─── People ────────────────────────────────────────────────────────────────

export type PersonRole = 'owner' | 'admin' | 'people_manager' | 'member'
export type SignupMode = 'invite_only' | 'open' | 'closed'
/** What the caller may do to one person; the server works it out from both roles. */
export type PersonAction = 'reset' | 'disable' | 'enable' | 'role' | 'remove' | 'ownership'

export interface Person {
  id: string
  name: string | null
  email: string | null
  role: PersonRole
  joinedAt: string
  lastSignInAt: string | null
  disabled: boolean
  mustChangePassword: boolean
  titles: number
  you: boolean
  actions: PersonAction[]
}

export interface PendingInvite {
  id: string
  email: string | null
  name: string | null
  note: string | null
  role: PersonRole
  createdAt: string
  expiresAt: string
  expired: boolean
  by: string | null
}

export interface PeopleList {
  signup: SignupMode
  canChangeSignup: boolean
  canInvite: boolean
  canCopyLinks: boolean
  inviteRoles: PersonRole[]
  givableRoles: PersonRole[]
  people: Person[]
  invites: PendingInvite[]
}

export function usePeople() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['admin', 'people', user?.id],
    enabled: !!user && !!supabase,
    queryFn: () => adminCall<PeopleList>('people.list'),
  })
}

export function useRefreshPeople() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const id = user?.id
  return useCallback(() => queryClient.invalidateQueries({ queryKey: ['admin', 'people', id] }), [queryClient, id])
}

/** The address an invite token opens. */
export const inviteUrl = (token: string) => `${window.location.origin}${import.meta.env.BASE_URL}join/${token}`

// ─── Joining (no sign-in needed) ───────────────────────────────────────────

export async function joinCall<T>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase!.functions.invoke('join', { body: { action, ...body } })
  if (error) throw await functionError(error)
  return data as T
}

/** Who can make an account here, for the sign-in page. Null while loading or when it can't be read. */
export function useSignupMode() {
  return useQuery({
    queryKey: ['signup-mode'],
    enabled: !!supabase,
    staleTime: 5 * 60_000,
    retry: 1,
    queryFn: () => joinCall<{ signup: SignupMode }>('signup.mode').then((r) => r.signup),
  })
}
