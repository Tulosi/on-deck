// The whole self-host path for data, minus the network: the browser's remote driver → the container's API → the
// SQLite driver. Plus what the API must refuse.
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1'
import { createApi } from './api.ts'
import { migrate, openDatabase } from './db/migrate.ts'
import { createRemoteData, RemoteError } from '../src/lib/data/remoteDriver.ts'
import type { AuthStore, FunctionsStore } from '../src/lib/data/types.ts'

async function setup() {
  const db = openDatabase(':memory:')
  await migrate(db)
  db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('alice', 'a@example.com', 'x'), ('bob', 'b@example.com', 'x')").run()
  db.prepare("INSERT INTO titles (id, media_type, source, source_id, title) VALUES ('t1', 'tv', 'tmdb', '1', 'Silo')").run()
  // Until Stage 2d the person is named by a header; the real thing is a session.
  const api = createApi(db, (req) => req.headers.get('x-test-user'))
  const as = (user: string | null, onSignedOut?: () => void) =>
    createRemoteData({} as AuthStore, {} as FunctionsStore, {
      headers: (): Record<string, string> => (user ? { 'x-test-user': user } : {}),
      onSignedOut,
      fetch: async (url, init) => (await api(new Request(`http://x${url}`, init as RequestInit))) ?? new Response('{}', { status: 404 }),
    })
  return { db, api, as }
}

Deno.test('a call from the browser driver runs over SQLite as the signed-in person', async () => {
  const { as } = await setup()
  const alice = as('alice')
  await alice.items.ensure('t1')
  const [item] = await alice.items.listAll()
  assertEquals((item.title as Record<string, unknown>).title, 'Silo')
  const stamped = await alice.items.update(item.id as string, { progress: 'in_progress' })
  assert(stamped.last_activity_at)
  assertEquals(
    (await alice.history.list()).map((h) => h.kind),
    ['started'],
  )
  assertEquals((await as('bob').items.listAll()).length, 0)
})

Deno.test('errors keep their meaning across the wire; a signed-out call says so', async () => {
  const { as } = await setup()
  const alice = as('alice')
  await alice.items.ensure('t1')
  const id = ((await alice.items.listAll())[0] as { id: string }).id
  const err = await assertRejects(() => as('bob').items.update(id, { notes: 'x' }), RemoteError)
  assertEquals([err.code, err.status], ['not_your_item', 403])
  await alice.calendarFeed.create('alice', { replace: false })
  assertEquals((await assertRejects(() => alice.calendarFeed.create('alice', { replace: false }), RemoteError)).code, 'already_exists')
  assertEquals((await assertRejects(() => alice.items.update(id, { nope: 1 }), RemoteError)).code, 'unknown_column:user_items.nope')
  let out = 0
  await assertRejects(() => as(null, () => out++).items.listAll(), RemoteError, 'not_signed_in')
  assertEquals(out, 1)
})

Deno.test('only real stores and methods are reachable; the public pages need no sign-in and nothing else', async () => {
  const { api, as } = await setup()
  const call = async (path: string, body: unknown, user = 'alice') =>
    (await api(new Request(`http://x${path}`, { method: 'POST', headers: { 'x-test-user': user }, body: JSON.stringify(body) })))!
  for (const body of [
    { store: 'items', method: 'constructor', args: [] },
    { store: 'items', method: '__proto__', args: [] },
    { store: 'items', method: 'nope', args: [] },
    { store: 'auth', method: 'signIn', args: [] },
    { store: 'publicShare', method: 'rows', args: ['x'] },
    { store: '__proto__', method: 'x', args: [] },
  ])
    assertEquals((await (await call('/api/data', body)).json()).error, 'unknown_call', JSON.stringify(body))
  assertEquals((await call('/api/data', 'not an object')).status, 400)
  assertEquals((await (await api(new Request('http://x/api/data', { method: 'GET' })))!.json()).error, 'method_not_allowed')
  assertEquals(await api(new Request('http://x/elsewhere', { method: 'POST' })), null)

  const alice = as('alice')
  await alice.items.ensure('t1')
  const link = await alice.shares.create({ mediaType: 'tv', collectionId: null, view: null })
  const signedOut = as(null)
  assertEquals((await signedOut.publicShare.rows(link.token)).length, 1)
  assertEquals((await signedOut.publicShare.info(link.token))[0].expired, false)
  await assertRejects(() => signedOut.shares.active(), RemoteError, 'not_signed_in')
})
