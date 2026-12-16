// Accounts on the self-host server: sign-in, sessions, the first-launch owner, password changes and reset links.
import { assert, assertEquals } from 'jsr:@std/assert@1'
import { createAuth, hashPassword, verifyPassword } from './auth.ts'
import { migrate, openDatabase } from './db/migrate.ts'

let n = 0
async function setup() {
  const db = openDatabase(':memory:')
  await migrate(db)
  const auth = createAuth(db, { iterations: 1000 })
  // Each test comes from its own address, so the sign-in throttle (kept in memory) doesn't carry over.
  const ip = `10.0.0.${++n}`
  const call = async (action: string, body: unknown = {}, headers: Record<string, string> = {}) => {
    const res = await auth.handle(
      new Request(`http://deck.test/api/auth/${action}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...headers },
        body: JSON.stringify(body),
      }),
    )
    return { res: res!, body: (await res!.clone().json()) as Record<string, unknown> }
  }
  const cookieOf = (res: Response) => res.headers.get('set-cookie')?.split(';')[0] ?? ''
  return { db, auth, call, cookieOf }
}
const PW = 'correct horse battery 7'

Deno.test('passwords: hashed with a salt, verified, wrong ones refused', async () => {
  const a = await hashPassword(PW, 1000)
  const b = await hashPassword(PW, 1000)
  assert(a.startsWith('pbkdf2-sha256$1000$') && a !== b)
  assert(await verifyPassword(PW, a))
  assert(!(await verifyPassword('nope', a)))
  assert(!(await verifyPassword(PW, 'plain-text')))
})

Deno.test('first launch: the first account is the owner and setup closes; a second try is refused', async () => {
  const { db, call, cookieOf } = await setup()
  assertEquals((await call('status')).body, { user: null, needsSetup: true })
  assertEquals((await call('setup', { email: 'bad', password: PW })).res.status, 400)
  assertEquals((await call('setup', { email: 'a@x.com', password: 'short' })).res.status, 400)
  const made = await call('setup', { email: 'A@x.com', password: PW, name: 'Ann' })
  assertEquals(made.res.status, 200)
  assertEquals(db.prepare('SELECT role, display_name FROM profiles').get(), { role: 'owner', display_name: 'Ann' })
  const cookie = made.res.headers.get('set-cookie')!
  assert(cookie.includes('HttpOnly') && cookie.includes('SameSite=Lax') && !cookie.includes('Secure'))
  const status = await call('status', {}, { cookie: cookieOf(made.res) })
  assertEquals((status.body.user as { email: string }).email, 'a@x.com')
  assertEquals(status.body.needsSetup, false)
  assertEquals((await call('setup', { email: 'b@x.com', password: PW })).res.status, 403)
})

Deno.test('sign-in: right password works, wrong password and unknown email look the same, sessions are stored hashed', async () => {
  const { db, auth, call, cookieOf } = await setup()
  await auth.createAccount({ email: 'a@x.com', password: PW })
  const bad = await call('signin', { email: 'a@x.com', password: 'wrong' })
  const ghost = await call('signin', { email: 'ghost@x.com', password: 'wrong' })
  assertEquals([bad.res.status, bad.body], [400, { error: 'invalid_credentials' }])
  assertEquals([ghost.res.status, ghost.body], [400, { error: 'invalid_credentials' }])
  const ok = await call('signin', { email: ' A@X.com ', password: PW })
  assertEquals(ok.res.status, 200)
  const token = cookieOf(ok.res).split('=')[1]
  const stored = db.prepare('SELECT token_hash FROM sessions').get() as { token_hash: string }
  assert(stored.token_hash !== token && !JSON.stringify(db.prepare('SELECT * FROM sessions').all()).includes(token))
  assert(db.prepare('SELECT last_sign_in_at FROM users').get() !== null)
  assertEquals((await auth.userFromRequest(new Request('http://deck.test/x', { headers: { cookie: cookieOf(ok.res) } })))?.email, 'a@x.com')
  assertEquals(await auth.userFromRequest(new Request('http://deck.test/x', { headers: { cookie: 'ondeck_session=nope' } })), null)
  assertEquals(await auth.userFromRequest(new Request('http://deck.test/x')), null)
})

Deno.test('sign-in is throttled after ten wrong tries', async () => {
  const { auth, call } = await setup()
  await auth.createAccount({ email: 'a@x.com', password: PW })
  for (let i = 0; i < 10; i++) assertEquals((await call('signin', { email: 'a@x.com', password: 'wrong' })).res.status, 400)
  assertEquals((await call('signin', { email: 'a@x.com', password: PW })).res.status, 429)
})

Deno.test('sign out ends the session; an expired or disabled one stops working', async () => {
  const { db, auth, call, cookieOf } = await setup()
  const id = await auth.createAccount({ email: 'a@x.com', password: PW })
  const cookie = cookieOf((await call('signin', { email: 'a@x.com', password: PW })).res)
  const who = (c: string) => auth.userFromRequest(new Request('http://deck.test/x', { headers: { cookie: c } }))
  assert(await who(cookie))
  db.prepare("UPDATE sessions SET expires_at = '2020-01-01T00:00:00.000Z'").run()
  assertEquals(await who(cookie), null)
  const second = cookieOf((await call('signin', { email: 'a@x.com', password: PW })).res)
  assert(await who(second))
  auth.setDisabled(id, true)
  assertEquals(await who(second), null)
  assertEquals((await call('signin', { email: 'a@x.com', password: PW })).res.status, 400)
  auth.setDisabled(id, false)
  const third = cookieOf((await call('signin', { email: 'a@x.com', password: PW })).res)
  const out = await call('signout', {}, { cookie: third })
  assert(out.res.headers.get('set-cookie')!.includes('Max-Age=0'))
  assertEquals(await who(third), null)
})

Deno.test('a change sent from another site is refused; the same site, scripts and other allowed addresses are fine', async () => {
  const { auth, call, cookieOf } = await setup()
  await auth.createAccount({ email: 'a@x.com', password: PW })
  const cookie = cookieOf((await call('signin', { email: 'a@x.com', password: PW })).res)
  const as = (origin: string | null, extra: Record<string, string> = {}) =>
    auth.userFromRequest(
      new Request('http://deck.test/api/data', {
        method: 'POST',
        headers: { cookie, host: 'deck.test', ...(origin ? { origin } : {}), ...extra },
      }),
    )
  assertEquals(await as('https://evil.example'), null)
  assert(await as('http://deck.test'))
  assert(await as(null))
  assertEquals((await call('signin', { email: 'a@x.com', password: PW }, { origin: 'https://evil.example' })).res.status, 403)
})

Deno.test('changing the password ends the other sessions, keeps this one, and clears the "choose a new password" flag', async () => {
  const { db, auth, call, cookieOf } = await setup()
  const id = await auth.createAccount({ email: 'a@x.com', password: PW })
  db.prepare("UPDATE profiles SET must_change_password = 1, password_problem = 'weak' WHERE user_id = ?").run(id)
  const first = cookieOf((await call('signin', { email: 'a@x.com', password: PW })).res)
  const second = cookieOf((await call('signin', { email: 'a@x.com', password: PW })).res)
  assertEquals((await call('password', { password: 'x' }, { cookie: first })).res.status, 400)
  assertEquals((await call('password', { password: 'another long phrase 99' })).res.status, 401)
  assertEquals((await call('password', { password: 'another long phrase 99' }, { cookie: first })).res.status, 200)
  const who = (c: string) => auth.userFromRequest(new Request('http://deck.test/x', { headers: { cookie: c } }))
  assert(await who(first))
  assertEquals(await who(second), null)
  assertEquals(db.prepare('SELECT must_change_password AS f, password_problem AS p FROM profiles').get(), { f: 0, p: null })
  assertEquals((await call('signin', { email: 'a@x.com', password: PW })).res.status, 400)
  assertEquals((await call('signin', { email: 'a@x.com', password: 'another long phrase 99' })).res.status, 200)
})

Deno.test('reset links work once, expire, and stop working for a disabled account', async () => {
  const { db, auth, call, cookieOf } = await setup()
  const id = await auth.createAccount({ email: 'a@x.com', password: PW })
  const token = await auth.makeResetToken(id)
  assertEquals((await call('recover', { token: 'x'.repeat(43) })).res.status, 400)
  const ok = await call('recover', { token })
  assertEquals(ok.res.status, 200)
  assert((await auth.userFromRequest(new Request('http://deck.test/x', { headers: { cookie: cookieOf(ok.res) } })))?.id === id)
  assertEquals((await call('recover', { token })).res.status, 400) // used
  const old = await auth.makeResetToken(id)
  db.prepare("UPDATE reset_tokens SET expires_at = '2020-01-01T00:00:00.000Z' WHERE used_at IS NULL").run()
  assertEquals((await call('recover', { token: old })).res.status, 400) // expired
  const last = await auth.makeResetToken(id)
  auth.setDisabled(id, true)
  assertEquals((await call('recover', { token: last })).res.status, 400)
  auth.cleanup()
  assertEquals((db.prepare('SELECT count(*) AS n FROM reset_tokens').get() as { n: number }).n, 1)
})

Deno.test('the cookie is Secure behind https; unknown calls and GETs are refused', async () => {
  const { auth, call } = await setup()
  await auth.createAccount({ email: 'a@x.com', password: PW })
  const res = (await call('signin', { email: 'a@x.com', password: PW }, { 'x-forwarded-proto': 'https' })).res
  assert(res.headers.get('set-cookie')!.includes('; Secure'))
  assertEquals((await call('nothing')).res.status, 404)
  assertEquals((await auth.handle(new Request('http://deck.test/api/auth/status')))!.status, 405)
  assertEquals(await auth.handle(new Request('http://deck.test/api/data', { method: 'POST' })), null)
})

Deno.test(
  'an older sign-in has to give the current password to change it; a new one, or one told to choose a new password, does not',
  async () => {
    const { db, auth, call, cookieOf } = await setup()
    const id = await auth.createAccount({ email: 'a@x.com', password: PW })
    const cookie = cookieOf((await call('signin', { email: 'a@x.com', password: PW })).res)
    const NEW = 'another long phrase 99'
    // Just signed in: no current password needed.
    assertEquals((await call('password', { password: NEW }, { cookie })).res.status, 200)
    // The same sign-in an hour later: it must prove the current password.
    db.exec("UPDATE sessions SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 hour')")
    const again = 'a third long phrase 77'
    assertEquals((await call('password', { password: again }, { cookie })).res.status, 400)
    assertEquals((await call('password', { password: again, current: 'wrong wrong wrong' }, { cookie })).res.status, 400)
    assertEquals((await call('password', { password: again, current: NEW }, { cookie })).res.status, 200)
    // Told to choose a new password (an admin set it): the old sign-in may.
    db.prepare('UPDATE profiles SET must_change_password = 1 WHERE user_id = ?').run(id)
    assertEquals((await call('password', { password: 'a fourth long phrase 55' }, { cookie })).res.status, 200)
  },
)
