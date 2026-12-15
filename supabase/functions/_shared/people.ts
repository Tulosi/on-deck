// Accounts and invites on Supabase, shared by the `admin` and `join` functions. The rules themselves (tokens,
// expiry, who can give which role) are in _shared/admin/; this file is the Supabase side the 1.0 server replaces.
import { HttpError } from './http.ts'
import { store } from './store.ts'
import { DEFAULT_SIGNUP, isSignupMode, type SignupMode } from './admin/invites.ts'
import type { Role } from './admin/roles.ts'

export async function signupMode(): Promise<SignupMode> {
  const value = await store().settings.get('signup')
  return isSignupMode(value) ? value : DEFAULT_SIGNUP
}

export async function setSignupMode(mode: SignupMode, by: string) {
  await store().settings.set('signup', mode, by)
}

/**
 * Makes an account (email confirmed: an invite or the admin vouches for it) and sets its profile. Throws a 409 in
 * plain words when the email is taken.
 */
export async function createAccount(a: { email: string; password: string; name: string | null; role: Role; mustChange?: boolean }) {
  let id: string
  try {
    id = await store().accounts.create({ email: a.email, password: a.password, name: a.name })
  } catch (error) {
    const msg = (error as { message?: string } | null)?.message ?? ''
    if (/already|registered|exists/i.test(msg)) throw new HttpError(409, 'There’s already an account with that email.')
    if (/password/i.test(msg)) throw new HttpError(400, 'That password isn’t allowed. Try a longer one.')
    throw error
  }
  try {
    await store().accounts.setProfile(id, { role: a.role, mustChangePassword: !!a.mustChange, ...(a.name ? { displayName: a.name } : {}) })
  } catch (e2) {
    await store().accounts.remove(id)
    throw e2
  }
  return id
}

export async function displayNameOf(userId: string | null): Promise<string | null> {
  if (!userId) return null
  return await store().accounts.displayName(userId)
}
