// The Admin area's server side (docs/ADMIN-BUILD-PLAN.md). Every action checks the caller's role here; the app only
// hides what a role can't use. Caller must be signed in; the scheduled job can't call it.
//   POST { action: 'me' } → { role, permissions }
import { admin, HttpError, isJob, json, requireUser, serve } from '../_shared/http.ts'
import { isRole, permissionsOf, type Role } from '../_shared/admin/roles.ts'

// deno-lint-ignore no-explicit-any
type Json = Record<string, any>

async function roleOf(userId: string): Promise<Role> {
  const { data, error } = await admin().from('profiles').select('role').eq('user_id', userId).maybeSingle()
  if (error) throw error
  return isRole(data?.role) ? data.role : 'member'
}

serve(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed')
  if (isJob(req)) throw new HttpError(403, 'not_allowed')
  const user = await requireUser(req)
  const body = (await req.json().catch(() => null)) as Json | null
  const role = await roleOf(user.id)

  switch (body?.action) {
    case 'me':
      return json({ role, permissions: permissionsOf(role) })
    default:
      throw new HttpError(400, 'unknown_action')
  }
})
