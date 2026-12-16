// Sign-in for the self-host build (Stage 2d of docs/SELFHOST-PLAN.md): talks to the container's /api/auth routes. The
// session itself is a cookie the server sets (HttpOnly, so this code never sees it); here we only know who is signed
// in, which the server tells us. Functions are called the same way, with the cookie going along.
import type { AuthSession, AuthStore, FunctionsStore } from './types'

/** What the server's short error names say, in the words plainError (lib/errors.ts) turns into plain sentences. */
const WORDS: Record<string, string> = {
  invalid_credentials: 'Invalid login credentials',
  too_many_tries: 'Too many requests. Wait a minute, then try again.',
  invalid_link: 'Email link is invalid or has expired.',
  setup_closed: 'This On Deck already has its first account. Sign in instead.',
  bad_email: 'That doesn’t look like an email address.',
  wrong_origin: 'This address isn’t allowed to sign in here.',
  not_signed_in: 'You’ve been signed out. Sign in again to keep going.',
}

export interface RemoteAuthOptions {
  baseUrl?: string
  fetch?: typeof fetch
}

export function createRemoteAuth(opts: RemoteAuthOptions = {}): AuthStore & { notifySignedOut(): void } {
  const doFetch = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a))
  const listeners = new Set<(event: string, session: AuthSession | null) => void>()
  let session: AuthSession | null = null

  async function call<T = Record<string, unknown>>(action: string, body: unknown = {}): Promise<T> {
    const res = await doFetch(`${opts.baseUrl ?? ''}/api/auth/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const payload = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string }
    if (!res.ok)
      throw Object.assign(new Error(payload.message ?? WORDS[payload.error ?? ''] ?? payload.error ?? 'Request failed'), {
        code: payload.error,
      })
    return payload
  }

  function set(next: AuthSession | null, event: string) {
    const changed = (next?.user.id ?? null) !== (session?.user.id ?? null)
    session = next
    if (changed || event === 'SIGNED_OUT') for (const l of listeners) l(event, next)
  }

  async function refresh(event: string) {
    const { user } = await call<{ user: { id: string; email: string } | null }>('status')
    set(user ? { user: { id: user.id, email: user.email } } : null, event)
    return session
  }

  return {
    getSession: () => refresh('INITIAL_SESSION').catch(() => null),
    onChange(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    async signIn(email, password) {
      const r = await call<{ userId: string; weakPasswordReasons: string[] }>('signin', { email, password })
      await refresh('SIGNED_IN')
      return { userId: r.userId, weakPasswordReasons: r.weakPasswordReasons ?? [] }
    },
    async setPassword(password, current) {
      await call('password', { password, current })
    },
    async signOut() {
      await call('signout').catch(() => undefined)
      set(null, 'SIGNED_OUT')
    },
    // No email on a self-hosted server: an admin makes the reset link (Admin → People) and passes it on.
    requestPasswordReset: () => Promise.reject(new Error('Ask the person who runs this On Deck for a reset link.')),
    pendingRecovery: () => null,
    recoverWithTokens: () => Promise.reject(new Error('Email link is invalid')),
    async recoverWithCode(token) {
      await call('recover', { token })
      await refresh('SIGNED_IN')
    },
    resetByAdmin: true,
    async needsSetup() {
      return (await call<{ needsSetup: boolean }>('status')).needsSetup
    },
    async setup(email, password, name) {
      await call('setup', { email, password, name })
      await refresh('SIGNED_IN')
    },
    notifySignedOut: () => set(null, 'SIGNED_OUT'),
  }
}

/** Calls an Edge Function handler running in the container; a failed call carries the server's answer as `context`. */
export function createRemoteFunctions(opts: RemoteAuthOptions = {}): FunctionsStore {
  const doFetch = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a))
  return {
    async invoke(name, body, o) {
      try {
        const res = await doFetch(`${opts.baseUrl ?? ''}/functions/v1/${name}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: o?.signal,
        })
        if (!res.ok) {
          const error = Object.assign(new Error(`Request failed (${res.status})`), { context: res })
          return { data: null, error }
        }
        const text = await res.text()
        return { data: (text ? JSON.parse(text) : null) as never, error: null }
      } catch (err) {
        return { data: null, error: err instanceof Error ? err : new Error('Request failed') }
      }
    },
  }
}
