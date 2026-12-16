// Accounts for the self-host server (Stage 2d of docs/SELFHOST-PLAN.md): password hashing, sign-in sessions in an
// HttpOnly cookie, the first-launch owner account, password changes, and reset links an admin hands out.
// Hosted keeps Supabase's auth; nothing here runs there.
//
//   POST /api/auth/status   → { user, needsSetup }
//   POST /api/auth/setup    { email, password }   the first account (the owner); only while there are no accounts
//   POST /api/auth/signin   { email, password }
//   POST /api/auth/signout
//   POST /api/auth/password { password }          change it (ends the person's other sessions)
//   POST /api/auth/recover  { token }             sign in from a reset link; the token works once
import type { DatabaseSync } from 'node:sqlite'
import { cleanEmail, hashToken, newToken, passwordProblem } from '../supabase/functions/_shared/admin/invites.ts'
import { callerOf, tooMany } from '../supabase/functions/_shared/rateLimit.ts'

export /** How long after signing in a password change doesn't ask for the current password again. */
const RECENT_SIGN_IN_MS = 10 * 60_000
const COOKIE = 'ondeck_session'
const SESSION_DAYS = 30
const RESET_MINUTES = 60
const ITERATIONS = 600_000
const DAY = 86_400_000

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

// ─── Passwords ─────────────────────────────────────────────────────────────

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits'])
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, 256),
  )
}

/** `pbkdf2-sha256$<rounds>$<salt>$<hash>`: the rounds travel with the hash, so they can be raised later. */
export async function hashPassword(password: string, iterations = ITERATIONS): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return `pbkdf2-sha256$${iterations}$${b64(salt)}$${b64(await derive(password, salt, iterations))}`
}

function sameBytes(a: Uint8Array, b: Uint8Array) {
  let diff = a.length ^ b.length
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0)
  return diff === 0
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, rounds, salt, hash] = stored.split('$')
  const iterations = Number(rounds)
  if (kind !== 'pbkdf2-sha256' || !Number.isInteger(iterations) || iterations < 1 || !salt || !hash) return false
  return sameBytes(await derive(password, unb64(salt), iterations), unb64(hash))
}

// ─── Cookies, origins ──────────────────────────────────────────────────────

function cookieValue(req: Request, name: string): string | null {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim()
  }
  return null
}

const isHttps = (req: Request) => (req.headers.get('x-forwarded-proto') ?? new URL(req.url).protocol.replace(':', '')) === 'https'

function sessionCookie(req: Request, token: string, days = SESSION_DAYS) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${days * 86400}${isHttps(req) ? '; Secure' : ''}`
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } })

export interface AuthOptions {
  /** Addresses (besides the one the page is served from) that may send changes, e.g. ALLOWED_ORIGINS. */
  allowedOrigins?: string[]
  /** Password-hash rounds; only tests lower it. */
  iterations?: number
}

export interface SignedIn {
  id: string
  email: string
}

export function createAuth(db: DatabaseSync, options: AuthOptions = {}) {
  const iterations = options.iterations ?? ITERATIONS
  const run = (sql: string, ...p: (string | number | null)[]) => db.prepare(sql).run(...p)
  const get = (sql: string, ...p: (string | number | null)[]) =>
    (db.prepare(sql).get(...p) as Record<string, string | number | null> | undefined) ?? null
  const iso = (ms = Date.now()) => new Date(ms).toISOString()
  // Looked up for an email that has no account, so a wrong email takes as long as a wrong password.
  const dummy = hashPassword('not a real password', iterations)

  /** A change request (anything but a read) must come from this site: a page on another address can't send one. */
  function originOk(req: Request): boolean {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true
    const origin = req.headers.get('origin')
    if (!origin) return true // not a browser page (curl, a script): a browser always sends it with a change
    let host: URL
    try {
      host = new URL(origin)
    } catch {
      return false
    }
    const own = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? new URL(req.url).host
    if (host.host === own) return true
    return (options.allowedOrigins ?? []).some((o) => {
      try {
        return !!o.trim() && new URL(o.trim()).origin === host.origin
      } catch {
        return false
      }
    })
  }

  async function newSession(userId: string, req: Request): Promise<string> {
    const token = newToken()
    run(
      'INSERT INTO sessions (user_id, token_hash, expires_at, user_agent) VALUES (?, ?, ?, ?)',
      userId,
      await hashToken(token),
      iso(Date.now() + SESSION_DAYS * DAY),
      (req.headers.get('user-agent') ?? '').slice(0, 200) || null,
    )
    return token
  }

  /** Who is signed in on this request, or null. A session lasts 30 days from when it was last used. */
  async function userFromRequest(req: Request): Promise<SignedIn | null> {
    const token = cookieValue(req, COOKIE)
    if (!token || !originOk(req)) return null
    const row = get(
      `SELECT s.id, s.expires_at, s.last_seen_at, u.id AS user_id, u.email, u.disabled_at
         FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
      await hashToken(token),
    )
    if (!row || row.disabled_at || (row.expires_at as string) <= iso()) return null
    // Touch it at most once an hour, so a busy page doesn't write on every call.
    if (Date.now() - Date.parse(row.last_seen_at as string) > 3_600_000) {
      run(
        'UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?',
        iso(),
        iso(Date.now() + SESSION_DAYS * DAY),
        row.id as string,
      )
    }
    return { id: row.user_id as string, email: row.email as string }
  }

  const needsSetup = () => get('SELECT 1 AS n FROM users LIMIT 1') === null

  /** Signs the person out everywhere. */
  function endSessions(userId: string) {
    run('DELETE FROM sessions WHERE user_id = ?', userId)
  }

  async function createAccount(a: { email: string; password: string }): Promise<string> {
    const hash = await hashPassword(a.password, iterations)
    try {
      db.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)').run(a.email.toLowerCase(), hash)
    } catch (err) {
      if (err instanceof Error && /UNIQUE/.test(err.message)) throw new Error('User already registered')
      throw err
    }
    return get('SELECT id FROM users WHERE email = ?', a.email.toLowerCase())!.id as string
  }

  async function setPassword(userId: string, password: string, keepToken?: string) {
    run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(password, iterations), userId)
    // A new password signs out every other device; this one stays.
    if (keepToken) run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', userId, await hashToken(keepToken))
    else run('DELETE FROM sessions WHERE user_id = ?', userId)
    // The "choose a new password" flag clears when a real new password is saved (hosted: a trigger on auth.users).
    run('UPDATE profiles SET must_change_password = 0, password_problem = NULL WHERE user_id = ?', userId)
  }

  async function makeResetToken(userId: string): Promise<string> {
    const token = newToken()
    run(
      'INSERT INTO reset_tokens (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
      await hashToken(token),
      userId,
      iso(Date.now() + RESET_MINUTES * 60_000),
    )
    return token
  }

  function setDisabled(userId: string, disabled: boolean) {
    run('UPDATE users SET disabled_at = ? WHERE id = ?', disabled ? iso() : null, userId)
    if (disabled) run('DELETE FROM sessions WHERE user_id = ?', userId)
  }

  /** Clears finished sessions and used or expired reset links. */
  function cleanup() {
    run('DELETE FROM sessions WHERE expires_at <= ?', iso())
    run('DELETE FROM reset_tokens WHERE used_at IS NOT NULL OR expires_at <= ?', iso())
  }

  async function body(req: Request): Promise<Record<string, unknown> | null> {
    const length = Number(req.headers.get('content-length') ?? 0)
    if (length > 10_000) return null
    try {
      const b = await req.json()
      return b && typeof b === 'object' ? (b as Record<string, unknown>) : null
    } catch {
      return null
    }
  }

  async function handle(req: Request): Promise<Response | null> {
    const { pathname } = new URL(req.url)
    if (!pathname.startsWith('/api/auth/')) return null
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
    if (!originOk(req)) return json({ error: 'wrong_origin' }, 403)
    const action = pathname.slice('/api/auth/'.length)
    const b = (await body(req)) ?? {}
    const who = callerOf(req)

    if (action === 'status') return json({ user: await userFromRequest(req), needsSetup: needsSetup() })

    if (action === 'signout') {
      const token = cookieValue(req, COOKIE)
      if (token) run('DELETE FROM sessions WHERE token_hash = ?', await hashToken(token))
      return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(req, '', 0) })
    }

    if (action === 'signin') {
      const email = cleanEmail(b.email)
      const password = typeof b.password === 'string' ? b.password : ''
      if (tooMany(`signin:${who}`, 40, 15 * 60_000) || tooMany(`signin:${who}:${email ?? ''}`, 10, 15 * 60_000))
        return json({ error: 'too_many_tries' }, 429)
      const user = email ? get('SELECT id, password_hash, disabled_at FROM users WHERE email = ?', email) : null
      const ok = await verifyPassword(password.slice(0, 1000), (user?.password_hash as string | undefined) ?? (await dummy))
      if (!user || !ok || user.disabled_at) return json({ error: 'invalid_credentials' }, 400)
      run('UPDATE users SET last_sign_in_at = ? WHERE id = ?', iso(), user.id as string)
      const token = await newSession(user.id as string, req)
      return json({ userId: user.id, weakPasswordReasons: [] }, 200, { 'Set-Cookie': sessionCookie(req, token) })
    }

    if (action === 'setup') {
      const email = cleanEmail(b.email)
      if (!needsSetup()) return json({ error: 'setup_closed' }, 403)
      if (!email) return json({ error: 'bad_email' }, 400)
      const problem = await passwordProblem(b.password)
      if (problem) return json({ error: 'weak_password', message: problem }, 400)
      // Two people opening a fresh server at once: only the first account becomes the owner.
      db.exec('BEGIN IMMEDIATE')
      let id: string
      try {
        if (!needsSetup()) {
          db.exec('ROLLBACK')
          return json({ error: 'setup_closed' }, 403)
        }
        id = await createAccount({ email, password: b.password as string })
        db.exec('COMMIT')
      } catch (err) {
        db.exec('ROLLBACK')
        throw err
      }
      const name = typeof b.name === 'string' ? b.name.trim().slice(0, 80) : ''
      if (name) run('UPDATE profiles SET display_name = ? WHERE user_id = ?', name, id)
      const token = await newSession(id, req)
      return json({ userId: id, weakPasswordReasons: [] }, 200, { 'Set-Cookie': sessionCookie(req, token) })
    }

    if (action === 'password') {
      const user = await userFromRequest(req)
      if (!user) return json({ error: 'not_signed_in' }, 401)
      // A sign-in older than a few minutes has to prove the current password first, so a browser left open can't
      // change it. A new sign-in (a reset link) is proof enough, and so is being asked to choose a new password.
      const keep = cookieValue(req, COOKIE) ?? undefined
      const session = keep ? get('SELECT created_at FROM sessions WHERE token_hash = ?', await hashToken(keep)) : null
      const fresh = !!session && Date.now() - Date.parse(session.created_at as string) < RECENT_SIGN_IN_MS
      const mustChange = !!get('SELECT 1 AS x FROM profiles WHERE user_id = ? AND must_change_password = 1', user.id)
      if (!fresh && !mustChange) {
        if (tooMany(`password:${user.id}`, 10, 15 * 60_000)) return json({ error: 'too_many_tries' }, 429)
        const row = get('SELECT password_hash FROM users WHERE id = ?', user.id)
        const current = typeof b.current === 'string' ? b.current.slice(0, 1000) : ''
        if (!row || !(await verifyPassword(current, row.password_hash as string))) return json({ error: 'invalid_credentials' }, 400)
      }
      const problem = await passwordProblem(b.password)
      if (problem) return json({ error: 'weak_password', message: problem }, 400)
      await setPassword(user.id, b.password as string, keep)
      return json({ ok: true })
    }

    if (action === 'recover') {
      if (tooMany(`recover:${who}`, 20, 15 * 60_000)) return json({ error: 'too_many_tries' }, 429)
      const token = typeof b.token === 'string' ? b.token : ''
      const hash = await hashToken(token)
      db.exec('BEGIN IMMEDIATE')
      let userId: string | null = null
      try {
        const r = get(
          `SELECT t.user_id FROM reset_tokens t JOIN users u ON u.id = t.user_id
            WHERE t.token_hash = ? AND t.used_at IS NULL AND t.expires_at > ? AND u.disabled_at IS NULL`,
          hash,
          iso(),
        )
        if (r) {
          run('UPDATE reset_tokens SET used_at = ? WHERE token_hash = ?', iso(), hash)
          userId = r.user_id as string
        }
        db.exec('COMMIT')
      } catch (err) {
        db.exec('ROLLBACK')
        throw err
      }
      if (!userId) return json({ error: 'invalid_link' }, 400)
      const session = await newSession(userId, req)
      return json({ userId }, 200, { 'Set-Cookie': sessionCookie(req, session) })
    }

    return json({ error: 'unknown_call' }, 404)
  }

  return { handle, userFromRequest, needsSetup, createAccount, setPassword, makeResetToken, setDisabled, endSessions, cleanup }
}

export type Auth = ReturnType<typeof createAuth>
