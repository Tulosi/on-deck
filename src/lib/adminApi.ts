// Calls to the `admin` function (Admin area). The function checks the caller's role for every action.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from './supabase'
import { useAuth } from './auth'
import { functionError } from './library'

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
  return () => queryClient.invalidateQueries({ queryKey: ['admin', 'services', user?.id] })
}
