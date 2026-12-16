import { createClient, type SupabaseClient } from '@supabase/supabase-js'

declare global {
  interface Window {
    /** Self-host build: the server writes this into /config.js (its address and public key), so one image fits every install. */
    __ONDECK__?: { url?: string; anonKey?: string; selfhost?: boolean; version?: string }
  }
}

const runtime = typeof window === 'undefined' ? undefined : window.__ONDECK__
const url = runtime?.url ?? (import.meta.env.VITE_SUPABASE_URL as string | undefined)
const anonKey = runtime?.anonKey ?? (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)

/**
 * Password-reset links are sent in the "implicit" style (tokens in the #fragment) so they work on any
 * device — the default PKCE style only works in the browser that asked for the reset, and changing the
 * email template to fix that needs custom SMTP. The main client is PKCE and would reject a fragment
 * link, so the tokens are captured and removed from the address bar here, before the client is created.
 * The reset page then turns them into a session (see pages/ResetPassword.tsx).
 */
function captureRecoveryTokens() {
  if (typeof window === 'undefined') return null
  const hash = new URLSearchParams(window.location.hash.slice(1))
  const access_token = hash.get('access_token')
  const refresh_token = hash.get('refresh_token')
  if (hash.get('type') !== 'recovery' || !access_token || !refresh_token) return null
  window.history.replaceState(null, '', window.location.pathname + window.location.search)
  return { access_token, refresh_token }
}

export const recoveryTokens = captureRecoveryTokens()

/**
 * Null until VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are set (see .env.example).
 * The app runs in "preview mode" on sample data while this is null.
 */
export const supabase: SupabaseClient | null =
  url && anonKey
    ? createClient(url, anonKey, {
        auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true },
      })
    : null

export const isSupabaseConfigured = supabase !== null

/** A self-hosted build with no Supabase to talk to: the container itself is the backend (src/lib/data/remoteAuth.ts). */
export const isSelfHosted = !!runtime?.selfhost && supabase === null

/**
 * Where the server functions are reached from outside the app, for links people copy (the calendar subscription):
 * the Supabase project hosted, this server's own address when self-hosted.
 */
export const functionsUrl = isSelfHosted && typeof window !== 'undefined' ? `${window.location.origin}/functions/v1` : `${url}/functions/v1`

/** Emails a password-reset link that works on any device (implicit flow; see captureRecoveryTokens). */
export async function requestPasswordReset(email: string, redirectTo: string) {
  if (!url || !anonKey) throw new Error('Supabase is not configured')
  const resetClient = createClient(url, anonKey, {
    auth: {
      flowType: 'implicit',
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: 'ondeck-reset-request',
    },
  })
  const { error } = await resetClient.auth.resetPasswordForEmail(email, { redirectTo })
  if (error) throw error
}
