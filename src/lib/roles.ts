// The signed-in person's role, for showing the Admin area (docs/ADMIN-BUILD-PLAN.md stage 1). This only decides what
// to show: the `admin` function checks the role again for everything it does.
import { useQuery } from '@tanstack/react-query'
import { supabase } from './supabase'
import { useAuth } from './auth'

export type Role = 'owner' | 'admin' | 'people_manager' | 'member'

export const ROLE_NAMES: Record<Role, string> = {
  owner: 'Owner',
  admin: 'Admin',
  people_manager: 'User manager',
  member: 'Member',
}

/** The Admin tabs each role can open (kept in step with supabase/functions/_shared/admin/roles.ts). */
const TABS: Record<Role, readonly AdminTab[]> = {
  owner: ['services', 'users', 'email'],
  admin: ['services', 'users', 'email'],
  people_manager: ['users'],
  member: [],
}

export type AdminTab = 'services' | 'users' | 'email'

export const adminTabsFor = (role: Role): readonly AdminTab[] => TABS[role]

/** The signed-in person's role; 'member' when signed out, while loading (check `loading`), or if it can't be read. */
export function useRole(): { role: Role; loading: boolean } {
  const { user, loading: authLoading } = useAuth()
  const q = useQuery({
    queryKey: ['role', user?.id],
    enabled: !!user && !!supabase,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase!.from('profiles').select('role').eq('user_id', user!.id).maybeSingle()
      if (error) return 'member' as Role // e.g. before the roles migration: show nothing extra
      return ((data?.role as Role | undefined) ?? 'member') as Role
    },
  })
  // Still loading while the session is being restored, or a deep link to /admin would be turned away as a member.
  return { role: q.data ?? 'member', loading: authLoading || (!!user && q.isPending) }
}
