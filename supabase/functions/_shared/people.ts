// Accounts and invites on Supabase, shared by the `admin` and `join` functions. The rules themselves (tokens,
// expiry, who can give which role) are in _shared/admin/; this file is the Supabase side the 1.0 server replaces.
import { admin, HttpError } from './http.ts'
import { DEFAULT_SIGNUP, isSignupMode, type SignupMode } from './admin/invites.ts'
import type { Role } from './admin/roles.ts'

export async function signupMode(): Promise<SignupMode> {
  const { data, error } = await admin().from('app_settings').select('value').eq('key', 'signup').maybeSingle()
  if (error) throw error
  return isSignupMode(data?.value) ? data.value : DEFAULT_SIGNUP
}

export async function setSignupMode(mode: SignupMode, by: string) {
  const { error } = await admin()
    .from('app_settings')
    .upsert({ key: 'signup', value: mode, updated_at: new Date().toISOString(), updated_by: by })
  if (error) throw error
}

/**
 * Makes an account (email confirmed: an invite or the admin vouches for it) and sets its profile. Throws a 409 in
 * plain words when the email is taken.
 */
export async function createAccount(a: { email: string; password: string; name: string | null; role: Role; mustChange?: boolean }) {
  const { data, error } = await admin().auth.admin.createUser({
    email: a.email,
    password: a.password,
    email_confirm: true,
    user_metadata: a.name ? { full_name: a.name } : {},
  })
  if (error || !data.user) {
    const msg = error?.message ?? ''
    if (/already|registered|exists/i.test(msg)) throw new HttpError(409, 'There’s already an account with that email.')
    if (/password/i.test(msg)) throw new HttpError(400, 'That password isn’t allowed. Try a longer one.')
    throw error ?? new Error('create_user_failed')
  }
  const id = data.user.id
  // The sign-up trigger made the profile; set what it can't know.
  const { error: e2 } = await admin()
    .from('profiles')
    .update({ role: a.role, must_change_password: !!a.mustChange, ...(a.name ? { display_name: a.name } : {}) })
    .eq('user_id', id)
  if (e2) {
    await admin().auth.admin.deleteUser(id)
    throw e2
  }
  return id
}

export async function displayNameOf(userId: string | null): Promise<string | null> {
  if (!userId) return null
  const { data } = await admin().from('profiles').select('display_name').eq('user_id', userId).maybeSingle()
  return data?.display_name ?? null
}
