// Contract tests for the SQLite driver: what each data-layer operation must do. The same behaviour is what the app
// gets from the hosted driver (pinned there by the recorded-call tests in src/lib/data/supabaseDriver.test.ts).
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1'
import type { DatabaseSync } from 'node:sqlite'
import { migrate, openDatabase } from '../db/migrate.ts'
import { createSqliteData, Forbidden, type SqliteData } from './sqlite.ts'

const sleep = (ms = 30) => new Promise((r) => setTimeout(r, ms))

async function setup() {
  const db = openDatabase(':memory:')
  await migrate(db)
  const user = (id: string, email: string) =>
    db.prepare('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)').run(id, email, 'x')
  user('alice', 'alice@example.com')
  user('bob', 'bob@example.com')
  const title = (id: string, type: string, name: string, extra: Record<string, string | number | null> = {}) =>
    db
      .prepare('INSERT INTO titles (id, media_type, source, source_id, title, metadata, release_date) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(
        id,
        type,
        type === 'game' ? 'igdb' : 'tmdb',
        id,
        name,
        JSON.stringify(extra.metadata ? JSON.parse(extra.metadata as string) : {}),
        (extra.release_date as string) ?? null,
      )
  title('t-silo', 'tv', 'Silo')
  title('t-dune', 'movie', 'Dune')
  title('t-game', 'game', 'Hades', { metadata: '{"developer":["Supergiant"],"status":"Released"}' })
  const a = createSqliteData(db, 'alice')
  const b = createSqliteData(db, 'bob')
  return { db, a, b }
}
const itemOf = async (d: SqliteData, titleId: string) => {
  const rows = (await d.items.listAll()).filter((r) => r.title_id === titleId)
  return rows[0] as Record<string, unknown>
}

Deno.test('items: listAll gives booleans, parsed JSON and the title joined in; people only see their own', async () => {
  const { a, b } = await setup()
  await a.items.ensure('t-silo')
  await a.items.ensure('t-silo') // already there: left alone
  await b.items.ensure('t-dune')
  const mine = await a.items.listAll()
  assertEquals(mine.length, 1)
  const row = mine[0]
  assertEquals(row.owned, false)
  assertEquals(row.plex_sync, true)
  assertEquals(row.past_completions, [])
  assertEquals(row.progress, 'wanted')
  assertEquals((row.title as Record<string, unknown>).title, 'Silo')
  assertEquals((row.title as Record<string, unknown>).genres, [])
  assert(!('user_id' in row))
  assertEquals((await b.items.listAll()).length, 1)
})

Deno.test("items: update hands back what the database stamped; other people's items can't be changed", async () => {
  const { a, b } = await setup()
  await a.items.ensure('t-silo')
  const id = (await itemOf(a, 't-silo')).id as string
  await sleep()
  const stamped = await a.items.update(id, { progress: 'in_progress', current_season: 2, started_at: '2026-12-01T00:00:00.000Z' })
  assertEquals(stamped.started_at, '2026-12-01T00:00:00.000Z')
  assert((stamped.updated_at as string) > ((await itemOf(a, 't-silo')).created_at as string))
  assert(stamped.last_activity_at)
  await assertRejects(() => b.items.update(id, { notes: 'mine now' }), Forbidden)
  await assertRejects(() => a.items.update(id, { user_id: 'bob' }), Forbidden)
  await assertRejects(() => a.items.update(id, { not_a_column: 1 }), Error, 'unknown_column')
  assertEquals((await itemOf(a, 't-silo')).notes, null)
})

Deno.test('items: adding many skips a title already in the library, but a value the table rejects fails the batch', async () => {
  const { a } = await setup()
  assertEquals(await a.items.insertMany([{ title_id: 't-silo' }, { title_id: 't-dune' }]), 2)
  assertEquals(await a.items.insertMany([{ title_id: 't-silo' }, { title_id: 't-game' }]), 1, 'the duplicate is skipped')
  // Not silently dropped: the same batch fails on hosted, and the import lists it.
  await assertRejects(() => a.items.insertMany([{ title_id: 't-silo', progress: 'in_progress', priority: 2 }]))
  assertEquals((await a.items.listAll()).length, 3)
})

Deno.test('items: archive, remove, and removing by title', async () => {
  const { a, b } = await setup()
  await a.items.ensure('t-silo')
  await a.items.ensure('t-dune')
  await b.items.ensure('t-silo')
  const ids = (await a.items.listAll()).map((r) => r.id as string)
  await a.items.setArchived([ids[0]], '2026-12-01T00:00:00.000Z')
  assertEquals((await a.items.listAll()).filter((r) => r.archived_at).length, 1)
  await a.items.setArchived([ids[0]], null)
  assertEquals((await a.items.listAll()).filter((r) => r.archived_at).length, 0)
  await b.items.remove(ids) // bob can't remove alice's
  assertEquals((await a.items.listAll()).length, 2)
  await a.items.removeByTitle('alice', 't-dune')
  await a.items.remove([ids[0], ids[1]])
  assertEquals((await a.items.listAll()).length, 0)
  assertEquals((await b.items.listAll()).length, 1)
})

Deno.test('history: a status change logs entries the way the hosted trigger does', async () => {
  const { db, a } = await setup()
  await a.items.ensure('t-silo')
  const id = (await itemOf(a, 't-silo')).id as string
  assertEquals((await a.history.list()).length, 0, 'wanted logs nothing')

  await a.items.update(id, { progress: 'in_progress', started_at: '2026-11-01T00:00:00.000Z' })
  assertEquals(
    (await a.history.list()).map((h) => [h.kind, h.at, h.source]),
    [['started', '2026-11-01T00:00:00.000Z', 'app']],
  )

  // Within 10 minutes a status change replaces the entry the last one made (a mis-tap, then the right status)...
  await a.items.update(id, { progress: 'completed', completed_at: '2026-12-01T00:00:00.000Z' })
  assertEquals(
    (await a.history.list()).map((h) => h.kind),
    ['finished'],
  )
  await a.items.update(id, { progress: 'in_progress' })
  assertEquals(
    (await a.history.list()).map((h) => h.kind),
    ['started'],
  )
  // ...but an older entry is history and stays.
  db.prepare("UPDATE history_entries SET created_at = '2026-01-01T00:00:00.000Z'").run()
  await a.items.update(id, { progress: 'completed', completed_at: '2026-12-01T00:00:00.000Z' })
  let log = await a.history.list()
  assertEquals(log.map((h) => h.kind).sort(), ['finished', 'started'])

  // Rating a completed item rates its latest finish and stamps when.
  await a.items.update(id, { verdict: 'liked', favourite: true })
  log = await a.history.list()
  const finished = log.find((h) => h.kind === 'finished')!
  assertEquals([finished.verdict, finished.favourite], ['liked', true])
  assert(finished.rated_at)

  // Dropping right after replaces the finish it just made.
  await a.items.update(id, { progress: 'dropped' })
  assertEquals((await a.history.list()).map((h) => h.kind).sort(), ['dropped', 'started'])
})

Deno.test('history: stalling keeps the page, catching up keeps the season, and resuming from stalled adds no "started"', async () => {
  const { a } = await setup()
  await a.items.ensure('t-silo')
  await a.items.ensure('t-dune')
  const tv = (await itemOf(a, 't-silo')).id as string
  const book = (await itemOf(a, 't-dune')).id as string
  await a.items.update(tv, { progress: 'caught_up', current_season: 3 })
  await a.items.update(book, { progress: 'in_progress' })
  await a.items.update(book, { progress: 'stalled', reading: { on: true, page: 120 } })
  let log = await a.history.list()
  assertEquals(log.find((h) => h.kind === 'caught_up')?.detail, { season: 3 })
  assertEquals(log.find((h) => h.kind === 'stalled')?.detail, { page: 120 })
  // Back from stalled within minutes: each change replaced the entry before it, and "started" isn't logged again.
  await a.items.update(book, { progress: 'in_progress' })
  log = await a.history.list()
  assertEquals(
    log.filter((h) => h.item_id === book),
    [],
  )
})

Deno.test('history: add, edit, remove, replace, and people can only touch their own', async () => {
  const { a, b } = await setup()
  await a.items.ensure('t-silo')
  const id = (await itemOf(a, 't-silo')).id as string
  await a.history.add({ itemId: id, kind: 'finished', at: '2026-01-01T00:00:00.000Z', verdict: 'liked', favourite: false, note: 'good' })
  const [entry] = await a.history.list()
  assertEquals([entry.source, entry.note, entry.verdict], ['manual', 'good', 'liked'])
  await a.history.update(entry.id, { note: 'great' })
  assertEquals((await a.history.list())[0].note, 'great')
  await assertRejects(
    () => b.history.add({ itemId: id, kind: 'finished', at: 'x', verdict: null, favourite: false, note: null }),
    Forbidden,
  )
  await b.history.remove(entry.id)
  assertEquals((await a.history.list()).length, 1)
  const ids = await a.history.insertMany([{ item_id: id, kind: 'started', at: '2025-01-01T00:00:00.000Z', source: 'import' }])
  assertEquals(ids.length, 1)
  await a.history.removeAppEntries(id) // none are "app" ones
  assertEquals((await a.history.list()).length, 2)
  await a.history.replaceForItem(id, [{ kind: 'finished', at: '2024-01-01T00:00:00.000Z' }])
  assertEquals(
    (await a.history.list()).map((h) => h.at),
    ['2024-01-01T00:00:00.000Z'],
  )
  await a.history.removeMany((await a.history.list()).map((h) => h.id))
  assertEquals((await a.history.list()).length, 0)
})

Deno.test('collections: lists oldest first with ordered titles; edits stay within your own', async () => {
  const { a, b } = await setup()
  await a.items.ensure('t-silo')
  await a.items.ensure('t-dune')
  const [i1, i2] = (await a.items.listAll()).map((r) => r.id as string)
  const { id } = await a.collections.create({ name: 'Weekend', description: null, rules: null })
  await sleep()
  await a.collections.create({ name: 'Later', description: 'd', rules: 'type=game' })
  await a.collections.addItem(id, i1, 0)
  await a.collections.addItem(id, i1, 5) // already in: left as it is
  await a.collections.addItem(id, i2, 1)
  let list = await a.collections.list()
  assertEquals(
    list.map((c) => c.name),
    ['Weekend', 'Later'],
  )
  assertEquals(
    list[0].collection_items.map((c) => [c.user_item_id, c.position]),
    [
      [i1, 0],
      [i2, 1],
    ],
  )
  await a.collections.setPosition(id, i1, 9)
  await a.collections.removeItem(id, i2)
  list = await a.collections.list()
  assertEquals(
    list[0].collection_items.map((c) => c.position),
    [9],
  )
  await a.collections.replaceItems(id, [i2, i1])
  assertEquals((await a.collections.list())[0].collection_items.map((c) => [c.user_item_id, c.position]).sort(), [
    [i1, 1],
    [i2, 0],
  ])
  await a.collections.update(id, { name: 'Renamed', description: 'x' })
  assertEquals((await a.collections.list())[0].name, 'Renamed')
  await assertRejects(() => b.collections.addItem(id, i1, 0), Forbidden)
  await assertRejects(() => a.collections.update(id, { user_id: 'bob' } as never), Forbidden)
  await b.collections.remove(id)
  assertEquals((await a.collections.list()).length, 2)
  await a.collections.remove(id)
  assertEquals((await a.collections.list()).length, 1)
  assertEquals((await a.collections.listForMerge())[0].name, 'Later')
  assertEquals(((await a.collections.exportRows())[0] as Record<string, unknown>).id, undefined)
})

Deno.test('notifications: newest first, read, cleared, restored, and faded-out ones listed with the cleared', async () => {
  const { db, a, b } = await setup()
  const add = (id: string, user: string, at: string, extra = '') =>
    db
      .prepare(
        `INSERT INTO notifications (id, user_id, kind, message, dedup_key, created_at${extra ? ', ' + extra.split('=')[0] : ''}) VALUES (?, ?, 'k', 'm', ?, ?${extra ? ', ' + extra.split('=')[1] : ''})`,
      )
      .run(id, user, id, at)
  add('n1', 'alice', '2026-12-01T00:00:00.000Z')
  add('n2', 'alice', '2026-12-02T00:00:00.000Z')
  add('n3', 'alice', '2026-12-03T00:00:00.000Z', "read_at='2026-10-01T00:00:00.000Z'")
  add('nb', 'bob', '2026-12-04T00:00:00.000Z')
  assertEquals(
    (await a.notifications.latest({ onlyUncleared: false, limit: 60 })).map((n) => n.id),
    ['n3', 'n2', 'n1'],
  )
  await a.notifications.setCleared(['n1'], true)
  assertEquals(
    (await a.notifications.latest({ onlyUncleared: true, limit: 60 })).map((n) => n.id),
    ['n3', 'n2'],
  )
  assertEquals(
    (await a.notifications.cleared({ fadedBefore: '2026-11-01T00:00:00.000Z', limit: 10 })).map((n) => n.id),
    ['n3', 'n1'],
  )
  await a.notifications.markRead(['n2'])
  assert((await a.notifications.latest({ onlyUncleared: false, limit: 5 })).find((n) => n.id === 'n2')?.read_at)
  await a.notifications.markRead() // every unread one
  await a.notifications.restore('n1', { markRead: true })
  assertEquals((await a.notifications.latest({ onlyUncleared: true, limit: 60 })).length, 3)
  await b.notifications.setCleared(['n2'], true) // not bob's
  assertEquals((await a.notifications.latest({ onlyUncleared: true, limit: 60 })).length, 3)
  assertEquals(
    (await b.notifications.latest({ onlyUncleared: false, limit: 60 })).map((n) => n.id),
    ['nb'],
  )
})

Deno.test('profile: read named columns, update, and the guards on role and the password flag', async () => {
  const { a, b } = await setup()
  assertEquals(await a.profile.read('alice', 'country_code, streaming_services, role'), {
    country_code: 'US',
    streaming_services: [],
    role: 'owner',
  })
  await a.profile.update('alice', { country_code: 'CA', card_chips: { a: true } })
  assertEquals((await a.profile.read('alice', 'country_code, card_chips'))?.card_chips, { a: true })
  await assertRejects(() => a.profile.read('bob', 'role'), Forbidden)
  await assertRejects(() => b.profile.update('bob', { role: 'owner' }), Forbidden)
  await assertRejects(() => a.profile.read('alice', 'role FROM users; --'), Error, 'unknown_column')
  await b.profile.update('bob', { must_change_password: true, password_problem: 'It is too short.' })
  await assertRejects(() => b.profile.update('bob', { must_change_password: false }), Forbidden)
  await assertRejects(() => b.profile.update('bob', { password_problem: 'other' }), Forbidden)
  await a.profile.setTimezoneIfChanged('alice', 'Europe/London')
  await a.profile.setTimezoneIfChanged('alice', 'Europe/London')
  assertEquals((await a.profile.read('alice', 'timezone'))?.timezone, 'Europe/London')
})

Deno.test('shares: create, list, expiry and revoke; the public page shows the right titles and honours expiry', async () => {
  const { db, a, b } = await setup()
  await a.items.ensure('t-silo')
  await a.items.ensure('t-game')
  await a.items.ensure('t-dune')
  const g = (await itemOf(a, 't-game')).id as string
  const dropped = (await itemOf(a, 't-dune')).id as string
  await a.items.update(dropped, { progress: 'dropped' })
  const link = await a.shares.create({ mediaType: 'game', collectionId: null, view: 'sort=priority' })
  assertEquals(link.media_type, 'game')
  assertEquals((await a.shares.active()).length, 1)
  assertEquals(await b.shares.active(), [])

  const info = await a.publicShare.info(link.token)
  assertEquals(info[0].expired, false)
  assertEquals(info[0].media_type, 'game')
  const rows = await a.publicShare.rows(link.token)
  assertEquals(rows.length, 1)
  assertEquals(rows[0].title, 'Hades')
  assertEquals(rows[0].byline, 'Supergiant')
  assertEquals(rows[0].details, { status: 'Released' })
  assertEquals(rows[0].owned, false)
  assert('priority' in rows[0])

  // A collection link shows its titles in order, and nothing else.
  const { id: col } = await a.collections.create({ name: 'Picks', description: 'd', rules: null })
  await a.collections.addItem(col, g, 0)
  const colLink = await a.shares.create({ mediaType: null, collectionId: col, view: null })
  assertEquals((await a.publicShare.info(colLink.token))[0].collection_name, 'Picks')
  assertEquals(
    (await a.publicShare.rows(colLink.token)).map((r) => r.title),
    ['Hades'],
  )
  await assertRejects(() => b.shares.create({ mediaType: null, collectionId: col, view: null }), Forbidden)

  // Expiry: past → expired, and the details are hidden; "never" brings it back.
  await a.shares.setExpiry(link.id, '2020-01-01T00:00:00.000Z')
  assertEquals((await a.publicShare.info(link.token))[0], {
    ...(await a.publicShare.info(link.token))[0],
    expired: true,
    media_type: null,
    view: null,
  })
  assertEquals(await a.publicShare.rows(link.token), [])
  await a.shares.setExpiry(link.id, null)
  assertEquals((await a.publicShare.rows(link.token)).length, 1)
  await a.shares.revoke(link.id)
  assertEquals(await a.publicShare.info(link.token), [])
  assertEquals((await a.shares.active()).length, 1)
  db.close()
})

Deno.test('push: devices list without their keys; a repeated endpoint is "already saved"; removal is your own', async () => {
  const { a, b } = await setup()
  assertEquals(await a.push.add('alice', { endpoint: 'https://p/1', p256dh: 'k', auth: 's', device: 'iPhone' }), true)
  assertEquals(await a.push.add('alice', { endpoint: 'https://p/1', p256dh: 'k', auth: 's', device: 'iPhone' }), false)
  const [d] = await a.push.list()
  assertEquals(d.device, 'iPhone')
  assert(!('p256dh' in d) && !('auth' in d))
  await b.push.removeById(d.id)
  assertEquals((await a.push.list()).length, 1)
  await a.push.removeByEndpoint('https://p/1')
  assertEquals((await a.push.list()).length, 0)
})

Deno.test('import skips, calendar feed, prices and status', async () => {
  const { db, a, b } = await setup()
  await a.importSkips.skip('alice', ['x', 'y', 'x'])
  assertEquals((await a.importSkips.list()).sort(), ['x', 'y'])
  await a.importSkips.unskip(['x'])
  assertEquals(await a.importSkips.list(), ['y'])
  assertEquals(await b.importSkips.list(), [])

  assertEquals(await a.calendarFeed.token(), null)
  const t1 = await a.calendarFeed.create('alice', { replace: false })
  assertEquals(await a.calendarFeed.token(), t1)
  await assertRejects(() => a.calendarFeed.create('alice', { replace: false }))
  const t2 = await a.calendarFeed.create('alice', { replace: true })
  assert(t1 !== t2)

  db.prepare(
    "INSERT INTO game_prices (title_id, country_code, currency, steam_price, is_free) VALUES ('t-game', 'CA', 'CAD', 12.5, 0)",
  ).run()
  assertEquals(
    (await a.prices.forCountry('ca')).map((p) => [p.steam_price, p.is_free]),
    [[12.5, false]],
  )
  assertEquals((await b.prices.forTitle('t-game', 'ca'))?.currency, 'CAD')
  assertEquals(await a.prices.forTitle('t-game', 'us'), null)

  db.prepare("INSERT INTO job_runs (job, ok, summary) VALUES ('daily', 1, '{\"n\":3}')").run()
  assertEquals((await a.status.lastJobRun('daily'))?.summary, { n: 3 })
  assertEquals(await a.status.lastJobRun('nope'), null)
  assertEquals(await a.status.newest('user_availability', 'checked_at'), null)
  assertEquals(await a.titles.findIds('game', 'igdb', ['t-game', 'zzz']), [{ id: 't-game', source_id: 't-game' }])
})

Deno.test('backup export and import pieces: export rows carry title and history; import writes are your own', async () => {
  const { a, b } = await setup()
  await a.items.ensure('t-silo')
  const id = (await itemOf(a, 't-silo')).id as string
  await a.items.update(id, { progress: 'completed', completed_at: '2026-12-01T00:00:00.000Z', verdict: 'liked' })
  const [row] = await a.items.exportRows('owned, progress, verdict', 'kind, at')
  assertEquals(row.progress, 'completed')
  assertEquals((row.title as Record<string, unknown>).title, 'Silo')
  assertEquals((row.history as unknown[]).length, 1)
  assertEquals((await a.items.titleRefs())[0], { id, title: { media_type: 'tv', source: 'tmdb', source_id: 't-silo' } })

  assertEquals(await a.items.insertMany([{ title_id: 't-silo' }, { title_id: 't-dune', owned: true }]), 1, 'one was already there')
  assertEquals(await a.items.addTracked({ user_id: 'alice', title_id: 't-dune' }), null)
  await assertRejects(() => b.items.addTracked({ user_id: 'alice', title_id: 't-game' }), Forbidden)
  await a.items.addImported('alice', 't-game', { progress: 'in_progress', owned: true, startedAt: '2026-12-02T00:00:00.000Z' })
  const game = await itemOf(a, 't-game')
  assertEquals([game.progress, game.owned], ['in_progress', true])
  assertEquals((await a.history.list()).find((h) => h.item_id === game.id)?.kind, 'started')
  await a.items.patch(id, { notes: 'n' })
  await assertRejects(() => b.items.patch(id, { notes: 'x' }), Forbidden)
})

Deno.test("deleting an account removes everything of theirs, and nothing of anyone else's", async () => {
  const { db, a, b } = await setup()
  await a.items.ensure('t-silo')
  await b.items.ensure('t-silo')
  const mine = (await itemOf(a, 't-silo')).id as string
  await a.items.update(mine, { progress: 'completed' })
  await a.collections.create({ name: 'c', description: null, rules: null })
  db.prepare("DELETE FROM users WHERE id = 'alice'").run()
  const n = (t: string, w: string) => (db.prepare(`SELECT count(*) AS n FROM ${t} WHERE ${w}`).get() as { n: number }).n
  assertEquals(
    [n('user_items', "user_id = 'alice'"), n('history_entries', "user_id = 'alice'"), n('collections', "user_id = 'alice'")],
    [0, 0, 0],
  )
  assertEquals(n('user_items', "user_id = 'bob'"), 1)
  assertEquals(n('titles', '1 = 1'), 3)
})
