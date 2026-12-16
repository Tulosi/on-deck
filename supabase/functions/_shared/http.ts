// Helpers shared by every Edge Function.
import { createClient, type SupabaseClient, type User } from 'npm:@supabase/supabase-js@2'

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

/** Throw this to return a specific status + error code from a handler. */
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code)
  }
}

/** Read a required secret or fail with a clear 500. */
export function secret(name: string): string {
  const value = Deno.env.get(name)
  if (!value) throw new HttpError(500, `missing_secret_${name}`)
  return value
}

/** Origins allowed to call a strict-CORS function from a browser: the site, local dev, and ALLOWED_ORIGINS. */
function originAllowed(origin: string): boolean {
  let host: URL
  try {
    host = new URL(origin)
  } catch {
    return false
  }
  if (host.hostname === 'localhost' || host.hostname === '127.0.0.1') return true
  const allowed = [Deno.env.get('APP_URL') ?? 'https://tulosi.github.io/on-deck', ...(Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',')]
  return allowed.some((entry) => {
    try {
      return !!entry.trim() && new URL(entry.trim()).origin === host.origin
    } catch {
      return false
    }
  })
}

/** Replace the wildcard CORS origin with the caller's own origin, or drop it when that origin isn't allowed. */
function restrictCors(req: Request, res: Response): Response {
  const headers = new Headers(res.headers)
  const origin = req.headers.get('Origin')
  headers.append('Vary', 'Origin')
  if (origin && originAllowed(origin)) headers.set('Access-Control-Allow-Origin', origin)
  else headers.delete('Access-Control-Allow-Origin')
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
}

/**
 * Wraps a handler with CORS preflight + error handling. `strictCors` limits browser access to the site's own
 * origin (for anonymous or non-browser endpoints); the default stays open because callers there must sign in.
 */
export function serve(handler: (req: Request) => Promise<Response>, options: { strictCors?: boolean } = {}) {
  const finish = (req: Request, res: Response) => (options.strictCors ? restrictCors(req, res) : res)
  const respond = async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return finish(req, new Response('ok', { headers: corsHeaders }))
    try {
      return finish(req, await handler(req))
    } catch (err) {
      if (err instanceof HttpError) return finish(req, json({ error: err.code }, err.status))
      console.error(err)
      return finish(req, json({ error: 'internal_error' }, 500))
    }
  }
  // The self-host server runs every function in one process: it sets this to collect each handler instead of
  // letting each function start its own listener (container/server.ts). On Supabase it's unset.
  const host = (globalThis as { __ONDECK_HOST__?: (handler: (req: Request) => Promise<Response>) => void }).__ONDECK_HOST__
  if (host) host(respond)
  else Deno.serve(respond)
}

/** Placeholder response for functions that aren't implemented yet. */
export function notImplemented(name: string, requiredSecrets: string[]): Response {
  const missing = requiredSecrets.filter((s) => !Deno.env.get(s))
  return json({ function: name, status: 'not_implemented', missingSecrets: missing }, 501)
}

// ─── Supabase access ───────────────────────────────────────────────────────

function serverKey(): string {
  // New-style projects expose secret keys as JSON ({"default": "sb_secret_…"}); fall back to the legacy key.
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}') as Record<string, string>
    const key = keys.default ?? Object.values(keys)[0]
    if (key) return key
  } catch {
    // fall through
  }
  return secret('SUPABASE_SERVICE_ROLE_KEY')
}

let adminClient: SupabaseClient | null = null

/** Service-role client: bypasses RLS. Only for writing shared caches — never return its data unfiltered. */
export function admin(): SupabaseClient {
  adminClient ??= createClient(secret('SUPABASE_URL'), serverKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  return adminClient
}

type Authenticator = (req: Request) => Promise<{ id: string; email: string } | null>
let authenticator: Authenticator | null = null

/** Self-host: how a request proves who it is, in place of Supabase's access token. Hosted never calls this. */
export function setAuthenticator(fn: Authenticator | null) {
  authenticator = fn
}

/**
 * Verifies the caller's Supabase session (the user access token supabase-js sends as the Bearer token).
 * Functions set verify_jwt = false in config.toml and check here instead, because the gateway check
 * doesn't support this project's new-style API keys.
 */
export async function requireUser(req: Request): Promise<User> {
  // The `daily` job calls functions on a user's behalf with the private JOB_SECRET and that user's id.
  const job = jobUserId(req)
  if (job) return { id: job } as User
  // Self-host: the container knows who is signed in from the session cookie (container/auth.ts).
  if (authenticator) {
    const person = await authenticator(req)
    if (!person) throw new HttpError(401, 'not_signed_in')
    return { id: person.id, email: person.email } as User
  }
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!token) throw new HttpError(401, 'not_signed_in')
  const { data, error } = await admin().auth.getUser(token)
  if (error || !data.user) throw new HttpError(401, 'not_signed_in')
  return data.user
}

// ─── Scheduled job access ─────────────────────────────────────────────────

/** Constant-time string comparison. */
function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a)
  const y = new TextEncoder().encode(b)
  if (x.length !== y.length) return false
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i]
  return diff === 0
}

/** True when the request carries the private job secret (`x-job-secret` = JOB_SECRET). */
export function isJob(req: Request): boolean {
  const expected = Deno.env.get('JOB_SECRET')
  const given = req.headers.get('x-job-secret')
  return !!expected && expected.length >= 32 && !!given && sameSecret(given, expected)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * For job calls: the user to act for (`x-job-user`), or the nil id for user-independent work (refreshing a
 * shared title). Null when this isn't a job call.
 */
function jobUserId(req: Request): string | null {
  if (!isJob(req)) return null
  const id = req.headers.get('x-job-user')
  return id && UUID.test(id) ? id : '00000000-0000-0000-0000-000000000000'
}
