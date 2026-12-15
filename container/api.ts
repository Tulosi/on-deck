// The container's data API (Stage 2c of docs/SELFHOST-PLAN.md). One endpoint carries every data-layer call:
//   POST /api/data    { store, method, args }   → { result }      signed in; runs as that person
//   POST /api/public  { method, args }          → { result }      no sign-in; the share-link pages only
// A call can only name a store and method that the SQLite driver really has (the list is read from the driver itself,
// so a new operation is reachable the moment it's added, and nothing else is). Who the person is comes from
// `authenticate`, which Stage 2d fills in with real sessions; the driver then scopes every query to that person.
import type { DatabaseSync } from 'node:sqlite'
import { createPublicShare, createSqliteData, Forbidden, type SqliteData } from './data/sqlite.ts'

export type Authenticate = (req: Request) => string | null | Promise<string | null>

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

const STORES = Object.keys(createSqliteData(new (await import('node:sqlite')).DatabaseSync(':memory:'), '_') as object).filter(
  (k) => k !== 'publicShare',
)
const PUBLIC_METHODS = ['info', 'rows']

/** The message a caller may see: what the person did wrong, never the database's own wording. */
function failure(err: unknown): Response {
  if (err instanceof Forbidden) return json({ error: err.message }, 403)
  const message = err instanceof Error ? err.message : String(err)
  if (/^unknown_column:/.test(message)) return json({ error: message }, 400)
  if (/UNIQUE constraint/.test(message)) return json({ error: 'already_exists' }, 409)
  if (/constraint failed|FOREIGN KEY|CHECK/.test(message)) return json({ error: 'invalid_value' }, 400)
  console.error(err)
  return json({ error: 'internal_error' }, 500)
}

async function readCall(req: Request): Promise<{ store?: string; method?: string; args: unknown[] } | null> {
  if (req.method !== 'POST') return null
  try {
    const body = await req.json()
    if (typeof body !== 'object' || body === null) return null
    const args = Array.isArray(body.args) ? body.args : []
    return { store: body.store, method: body.method, args }
  } catch {
    return null
  }
}

export function createApi(db: DatabaseSync, authenticate: Authenticate) {
  return async function handle(req: Request): Promise<Response | null> {
    const { pathname } = new URL(req.url)
    if (pathname !== '/api/data' && pathname !== '/api/public') return null
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
    const call = await readCall(req)
    if (!call || typeof call.method !== 'string') return json({ error: 'bad_request' }, 400)

    try {
      if (pathname === '/api/public') {
        if (!PUBLIC_METHODS.includes(call.method) || typeof call.args[0] !== 'string') return json({ error: 'unknown_call' }, 400)
        const share = createPublicShare(db) as unknown as Record<string, (t: string) => Promise<unknown>>
        return json({ result: await share[call.method](call.args[0]) })
      }
      const userId = await authenticate(req)
      if (!userId) return json({ error: 'not_signed_in' }, 401)
      if (typeof call.store !== 'string' || !STORES.includes(call.store)) return json({ error: 'unknown_call' }, 400)
      const store = (createSqliteData(db, userId) as SqliteData)[call.store as keyof SqliteData] as unknown as Record<string, unknown>
      const fn = Object.hasOwn(store, call.method) ? store[call.method] : undefined
      if (typeof fn !== 'function') return json({ error: 'unknown_call' }, 400)
      return json({ result: (await fn.apply(store, call.args)) ?? null })
    } catch (err) {
      return failure(err)
    }
  }
}
