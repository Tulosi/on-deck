import { describe, expect, it } from 'vitest'
import { functionError } from '../titleSources'
import { createRemoteAuth, createRemoteFunctions } from './remoteAuth'

type Reply = { status?: number; body: unknown }
function fakeServer(replies: Record<string, Reply | (() => Reply)>) {
  const calls: { url: string; body: unknown }[] = []
  const fetch: typeof globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const r = replies[url]
    const reply = typeof r === 'function' ? r() : r
    if (!reply) return new Response('{}', { status: 404 })
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { 'Content-Type': 'application/json' } })
  }) as unknown as typeof fetch
  return { fetch, calls }
}

describe('remote auth (self-host)', () => {
  it('signs in, tells listeners who is signed in, and signs out', async () => {
    let user: { id: string; email: string } | null = null
    const s = fakeServer({
      '/api/auth/signin': () => {
        user = { id: 'u1', email: 'a@x.com' }
        return { body: { userId: 'u1', weakPasswordReasons: [] } }
      },
      '/api/auth/status': () => ({ body: { user, needsSetup: false } }),
      '/api/auth/signout': () => {
        user = null
        return { body: { ok: true } }
      },
    })
    const auth = createRemoteAuth({ fetch: s.fetch })
    const events: string[] = []
    auth.onChange((event, session) => events.push(`${event}:${session?.user.email ?? '-'}`))
    expect(await auth.getSession()).toBeNull()
    expect((await auth.signIn('a@x.com', 'pw')).userId).toBe('u1')
    expect((await auth.getSession())?.user.email).toBe('a@x.com')
    await auth.signOut()
    expect(events).toEqual(['SIGNED_IN:a@x.com', 'SIGNED_OUT:-'])
  })

  it('says why a sign-in failed in words plainError understands', async () => {
    const s = fakeServer({
      '/api/auth/signin': { status: 400, body: { error: 'invalid_credentials' } },
      '/api/auth/setup': { status: 400, body: { error: 'weak_password', message: 'Use at least 8 characters.' } },
    })
    const auth = createRemoteAuth({ fetch: s.fetch })
    await expect(auth.signIn('a@x.com', 'bad')).rejects.toThrow('Invalid login credentials')
    await expect(auth.setup!('a@x.com', 'short')).rejects.toThrow('Use at least 8 characters.')
  })

  it('reads the first-run flag, and a session that ended on the server signs the page out', async () => {
    let signedIn = true
    const s = fakeServer({
      '/api/auth/status': () => ({ body: { user: signedIn ? { id: 'u1', email: 'a@x.com' } : null, needsSetup: true } }),
    })
    const auth = createRemoteAuth({ fetch: s.fetch })
    expect(await auth.needsSetup!()).toBe(true)
    await auth.getSession()
    const events: string[] = []
    auth.onChange((e) => events.push(e))
    signedIn = false
    auth.notifySignedOut()
    expect(events).toEqual(['SIGNED_OUT'])
  })

  it('has no email reset and no pending reset tokens in the address', async () => {
    const auth = createRemoteAuth({ fetch: fakeServer({}).fetch })
    expect(auth.resetByAdmin).toBe(true)
    expect(auth.pendingRecovery()).toBeNull()
    await expect(auth.requestPasswordReset('a@x.com', '/')).rejects.toThrow('reset link')
  })

  it('trades a reset code for a sign-in', async () => {
    const s = fakeServer({
      '/api/auth/recover': { body: { userId: 'u1' } },
      '/api/auth/status': { body: { user: { id: 'u1', email: 'a@x.com' }, needsSetup: false } },
    })
    const auth = createRemoteAuth({ fetch: s.fetch })
    await auth.recoverWithCode('code-1')
    expect(s.calls[0]).toEqual({ url: '/api/auth/recover', body: { token: 'code-1' } })
    expect((await auth.getSession())?.user.id).toBe('u1')
  })
})

describe('remote functions (self-host)', () => {
  it('returns the answer, or the failed response as `context` so functionError can read it', async () => {
    const s = fakeServer({
      '/functions/v1/ok': { body: { fine: true } },
      '/functions/v1/nope': { status: 403, body: { error: 'forbidden' } },
    })
    const fns = createRemoteFunctions({ fetch: s.fetch })
    expect(await fns.invoke('ok', { a: 1 })).toEqual({ data: { fine: true }, error: null })
    const failed = await fns.invoke('nope')
    expect(failed.data).toBeNull()
    expect((await functionError(failed.error)).message).toBe('forbidden')
  })

  it('a call that never reached the server is an error, not a throw', async () => {
    const fns = createRemoteFunctions({ fetch: (() => Promise.reject(new Error('Failed to fetch'))) as unknown as typeof fetch })
    const r = await fns.invoke('x')
    expect(r.error?.message).toBe('Failed to fetch')
  })
})
