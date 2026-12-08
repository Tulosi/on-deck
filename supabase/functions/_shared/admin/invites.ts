// Invite links and who can join (docs/ONBOARDING-ADMIN.md → People). Plain functions with no Supabase calls, so
// the 1.0 self-hosted server can use them as they are.

export const INVITE_DAYS = 7
export const NOTE_MAX = 200
export const NAME_MAX = 80
export const PASSWORD_MIN = 8

export type SignupMode = 'invite_only' | 'open' | 'closed'
export const SIGNUP_MODES: readonly SignupMode[] = ['invite_only', 'open', 'closed']
export const DEFAULT_SIGNUP: SignupMode = 'invite_only'
export const isSignupMode = (v: unknown): v is SignupMode => typeof v === 'string' && (SIGNUP_MODES as readonly string[]).includes(v)

export type InviteState = 'pending' | 'expired' | 'used' | 'cancelled'

export interface InviteTimes {
  expires_at: string
  used_at: string | null
  cancelled_at: string | null
}

export function inviteState(row: InviteTimes, now = Date.now()): InviteState {
  if (row.used_at) return 'used'
  if (row.cancelled_at) return 'cancelled'
  if (Date.parse(row.expires_at) <= now) return 'expired'
  return 'pending'
}

export const inviteExpiry = (now = Date.now()) => new Date(now + INVITE_DAYS * 86_400_000).toISOString()

/** A new invite token: 32 random bytes, URL-safe. */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

/** How a token is looked up: its SHA-256, hex. */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export const looksLikeToken = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{40,50}$/.test(v)

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** A trimmed, lower-cased email, or null when it isn't one. */
export function cleanEmail(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const e = v.trim().toLowerCase()
  return e.length <= 254 && EMAIL.test(e) ? e : null
}

/** A trimmed optional text up to `max` characters: null when empty, false when too long or not text. */
export function cleanText(v: unknown, max: number): string | null | false {
  if (v === undefined || v === null) return null
  if (typeof v !== 'string') return false
  const t = v.trim()
  if (!t) return null
  return t.length <= max ? t : false
}

/** Plain-words problem with a new password, or null. */
export function passwordProblem(v: unknown): string | null {
  if (typeof v !== 'string' || v.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`
  if (v.length > 72) return 'Use at most 72 characters.'
  return null
}
