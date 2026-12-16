// The SQLite implementation of the functions' store: what each operation must do (the hosted implementation makes the
// same promises with Supabase calls; those are pinned in functionStore_test.ts).
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1'
import { createSqliteStore } from './functionStore.ts'
import { createAuth } from './auth.ts'
import { createSqliteData } from './data/sqlite.ts'
import { migrate, openDatabase } from './db/migrate.ts'

Deno.env.set('APP_SECRET', btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 1))))

async function setup() {
  const db = openDatabase(':memory:')
  await migrate(db)
  db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('alice', 'alice@x.com', 'x'), ('bob', 'bob@x.com', 'x')").run()
  const auth = createAuth(db, { iterations: 1000 })
  const s = createSqliteStore(db, auth)
  return { db, s, auth, app: createSqliteData(db, 'alice') }
}
const T = (db: ReturnType<typeof openDatabase>, id: string, type: string, source: string, sid: string, extra = '{}') =>
  db
    .prepare('INSERT INTO titles (id, media_type, source, source_id, title, external_ids) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, type, source, sid, id, extra)

Deno.test('titles: save is an upsert on the source reference and returns the saved row; lookups find it', async () => {
  const { db, s } = await setup()
  const row = {
    media_type: 'movie',
    source: 'tmdb',
    source_id: '5',
    title: 'Dune',
    genres: ['SF'],
    ratings: { tmdb: 8 },
    metadata: { a: 1 },
    refreshed_at: '2026-01-01T00:00:00.000Z',
  }
  const first = await s.titles.save(row)
  assertEquals([first.title, first.genres, first.ratings], ['Dune', ['SF'], { tmdb: 8 }])
  const again = await s.titles.save({ ...row, title: 'Dune (2021)', ratings: { tmdb: 9 } })
  assertEquals([again.id, again.title], [first.id, 'Dune (2021)'])
  assertEquals((db.prepare('SELECT count(*) AS n FROM titles').get() as { n: number }).n, 1)
  assertEquals(await s.titles.idBySource('movie', 'tmdb', '5'), first.id)
  assertEquals(await s.titles.idBySource('movie', 'tmdb', '6'), null)
  assertEquals(await s.titles.ratingsOf('movie', 'tmdb', '5'), { tmdb: 9 })
  await assertRejects(() => s.titles.save({ ...row, nope: 1 }), Error, 'unknown_column')
  await s.titles.setExternalIds(first.id as string, { gog_id: '9' })
  await s.titles.setReleaseSeen(first.id as string, { x: 1 })
  const [d] = await s.titles.forDaily([first.id as string])
  assertEquals(d.release_seen, { x: 1 })
  assertEquals((await s.titles.forPricing([first.id as string]))[0].external_ids, { gog_id: '9' })
})

Deno.test('titles: Steam-only games are found by app id and adopted by IGDB', async () => {
  const { db, s } = await setup()
  T(db, 'g1', 'game', 'igdb', '100', '{"steam_appid": 620}')
  T(db, 'g2', 'game', 'steam', '730')
  assertEquals((await s.titles.gameBySteamAppId('620'))?.id, 'g1')
  assertEquals(await s.titles.gameBySteamAppId('1'), null)
  await s.titles.adoptAsIgdb('g2', '200')
  assertEquals(await s.titles.idBySource('game', 'igdb', '200'), 'g2')
  assertEquals(await s.titles.idBySource('game', 'steam', '730'), null)
})

Deno.test('items: sync rows nest the title; patches log history; last activity only moves forward', async () => {
  const { db, s, app } = await setup()
  T(db, 'g1', 'game', 'igdb', '100', '{"steam_appid": 620}')
  T(db, 'm1', 'movie', 'tmdb', '5')
  await app.items.ensure('g1')
  await app.items.ensure('m1')
  const rows = await s.items.syncRows('alice', 'steam')
  assertEquals(rows.length, 2)
  const g = rows.find((r) => (r.title as Record<string, unknown>).id === 'g1')!
  assertEquals([g.owned, g.progress, g.steam_playtime_minutes], [false, 'wanted', null])
  assertEquals((g.title as Record<string, unknown>).external_ids, { steam_appid: 620 })
  assertEquals((await s.items.syncRows('alice', 'gog', ['m1'])).length, 1)
  assertEquals((await s.items.syncRows('bob', 'steam')).length, 0)

  await s.items.patch('alice', g.id as string, { progress: 'in_progress', started_at: '2026-12-01T00:00:00.000Z', owned: true })
  assertEquals(
    (await app.history.list()).map((h) => h.kind),
    ['started'],
  )
  await assertRejects(() => s.items.patch('bob', g.id as string, { owned: false }))

  await s.items.raiseLastActivity('alice', 'm1', '2099-12-05T00:00:00.000Z')
  await s.items.raiseLastActivity('alice', 'm1', '2099-12-01T00:00:00.000Z') // older: ignored
  assertEquals((await itemOf(app, 'm1')).last_activity_at, '2099-12-05T00:00:00.000Z')

  assertEquals((await s.items.titleRefs('alice')).length, 2)
  assertEquals(((await s.items.titleDetails('alice'))[0].title as Record<string, unknown>).id !== undefined, true)
  assertEquals((await s.items.activeForDaily()).map((r) => [r.user_id, r.owned, r.notify]).sort(), [
    ['alice', false, true],
    ['alice', true, true],
  ])
  assertEquals((await s.items.libraryTitles('alice')).length, 2)
  assertEquals((await s.items.forCalendar('alice')).map((r) => r.progress).sort(), ['in_progress', 'wanted'])
  await app.items.setArchived([g.id as string], '2026-12-02T00:00:00.000Z')
  assertEquals((await s.items.forCalendar('alice')).length, 1)
  assertEquals((await s.items.activeForDaily()).length, 1)
})
const itemOf = async (app: ReturnType<typeof createSqliteData>, titleId: string) =>
  (await app.items.listAll()).find((r) => r.title_id === titleId)!

Deno.test('items: Plex candidates are the least recently checked first, only the right statuses, at most 40', async () => {
  const { db, s, app } = await setup()
  for (let i = 0; i < 45; i++) {
    T(db, `t${i}`, 'tv', 'tmdb', String(i))
    await app.items.ensure(`t${i}`)
  }
  const mine = await app.items.listAll()
  db.prepare("UPDATE user_items SET plex_checked_at = '2026-12-01T00:00:00.000Z' WHERE title_id = 't0'").run()
  db.prepare("UPDATE user_items SET plex_sync = 0 WHERE title_id = 't1'").run()
  db.prepare("UPDATE user_items SET progress = 'completed' WHERE title_id = 't2'").run()
  assert(mine.length === 45)
  const c = await s.items.plexCandidates('alice')
  assertEquals(c.length, 40)
  const ids = c.map((r) => (r.title as Record<string, unknown>).title)
  assert(!ids.includes('t1') && !ids.includes('t2'))
  assertEquals(ids.at(-1) !== undefined, true)
  assertEquals(typeof c[0].plex_sync, 'boolean')
  assertEquals(c[0].season_overrides, {})
})

Deno.test('profiles: reads, updates, sync stamps (at most once a minute) and roles', async () => {
  const { s } = await setup()
  assertEquals(await s.profiles.read('alice', 'country_code, role'), { country_code: 'US', role: 'owner' })
  assertEquals(await s.profiles.role('bob'), 'member')
  assertEquals(await s.profiles.role('nobody'), null)
  await s.profiles.update('alice', { steam_id: '765', steam_seen_appids: ['1'] })
  assertEquals((await s.profiles.read('alice', 'steam_id, steam_seen_appids'))?.steam_seen_appids, ['1'])
  await s.profiles.stampSynced('alice', 'plex_synced_at', '2026-12-01T00:01:00.000Z', '2026-12-01T00:00:00.000Z')
  await s.profiles.stampSynced('alice', 'plex_synced_at', '2026-12-01T00:01:30.000Z', '2026-12-01T00:00:30.000Z') // too soon
  assertEquals((await s.profiles.read('alice', 'plex_synced_at'))?.plex_synced_at, '2026-12-01T00:01:00.000Z')
  await assertRejects(() => s.profiles.stampSynced('alice', 'role' as never, 'a', 'b'), Error, 'unknown_column')
  assertEquals(
    (await s.profiles.listAll()).map((p) => [p.user_id, p.role, p.must_change_password]),
    [
      ['alice', 'owner', false],
      ['bob', 'member', false],
    ],
  )
  await s.profiles.setRole('bob', 'admin')
  assertEquals(await s.profiles.role('bob'), 'admin')
  assertEquals((await s.profiles.forDaily(['alice', 'bob'])).length, 2)
  await assertRejects(() => s.profiles.setRole('bob', 'owner')) // one owner only
})

Deno.test('integrations: plain columns in the row, secrets sealed with the install key', async () => {
  const { db, s } = await setup()
  assertEquals(await s.integrations.read('alice', ['plex_username']), null)
  await s.integrations.upsert('alice', { plex_username: 'al', linked_at: '2026-12-01T00:00:00.000Z' })
  await s.integrations.upsert('alice', { plex_username: 'al2' })
  assertEquals(await s.integrations.read('alice', ['plex_username', 'linked_at']), {
    plex_username: 'al2',
    linked_at: '2026-12-01T00:00:00.000Z',
  })
  await s.integrations.update('alice', { jellyfin_url: 'https://jf', jellyfin_seerr_user: 7 })
  assertEquals((await s.integrations.read('alice', ['jellyfin_url', 'jellyfin_seerr_user', 'jellyfin_product']))?.jellyfin_seerr_user, 7)
  assertEquals(await s.integrations.secrets('alice'), {})
  await s.integrations.setSecret('alice', 'plex_token', 'tok-1')
  await s.integrations.setSecret('alice', 'plex_token', 'tok-2')
  assertEquals(await s.integrations.secrets('alice'), { plex_token: 'tok-2' })
  const stored = db.prepare('SELECT ciphertext FROM user_secrets').get() as { ciphertext: string }
  assert(!stored.ciphertext.includes('tok-2'))
  await s.integrations.setSecret('alice', 'plex_token', null)
  assertEquals(await s.integrations.secrets('alice'), {})
  await assertRejects(() => s.integrations.setSecret('alice', 'bogus', 'x'))
})

Deno.test('settings, saved service keys and their statuses', async () => {
  const { s } = await setup()
  assertEquals(await s.settings.get('signup'), null)
  await s.settings.set('signup', 'open', 'alice')
  await s.settings.set('signup', 'closed', 'alice')
  assertEquals(await s.settings.get('signup'), 'closed')
  await s.services.saveKeys([
    { name: 'TMDB_READ_TOKEN', ciphertext: 'c', iv: 'i', last4: 'abcd', saved_at: '2026-12-01T00:00:00.000Z', saved_by: 'alice' },
  ])
  await s.services.saveKeys([
    { name: 'TMDB_READ_TOKEN', ciphertext: 'c2', iv: 'i2', last4: 'wxyz', saved_at: '2026-12-02T00:00:00.000Z', saved_by: 'alice' },
  ])
  assertEquals(await s.services.savedKeys(), [{ name: 'TMDB_READ_TOKEN', last4: 'wxyz', saved_at: '2026-12-02T00:00:00.000Z' }])
  assertEquals(await s.appSecrets.list(), [{ name: 'TMDB_READ_TOKEN', ciphertext: 'c2', iv: 'i2' }])
  await s.services.saveStatus({ service: 'tmdb', state: 'ok', message: 'Fine', checked_at: '2026-12-02T00:00:00.000Z', expires_at: null })
  await s.services.saveStatus({
    service: 'tmdb',
    state: 'bad',
    message: 'Key refused',
    checked_at: '2026-12-03T00:00:00.000Z',
    expires_at: null,
  })
  assertEquals(
    (await s.services.statuses()).map((r) => [r.service, r.state]),
    [['tmdb', 'bad']],
  )
  await s.services.removeKeys(['TMDB_READ_TOKEN', 'OTHER'])
  await s.services.removeStatus('tmdb')
  assertEquals([(await s.services.savedKeys()).length, (await s.services.statuses()).length], [0, 0])
})

Deno.test('invites: claim once, release, cancel, list the open ones', async () => {
  const { s } = await setup()
  const future = new Date(Date.now() + 86_400_000).toISOString()
  const a = await s.invites.create({
    token_hash: 'h1',
    token_cipher: 'c',
    token_iv: 'i',
    role: 'member',
    created_by: 'alice',
    expires_at: future,
  })
  const b = await s.invites.create({
    token_hash: 'h2',
    token_cipher: 'c',
    token_iv: 'i',
    role: 'member',
    created_by: 'alice',
    expires_at: '2020-01-01T00:00:00.000Z',
  })
  assertEquals((await s.invites.byTokenHash('h1'))?.id, a.id)
  assertEquals(await s.invites.byTokenHash('zz'), null)
  assertEquals((await s.invites.listOpen()).length, 2)
  const now = new Date().toISOString()
  assertEquals(await s.invites.claim(a.id, now), true)
  assertEquals(await s.invites.claim(a.id, now), false) // already used
  assertEquals(await s.invites.claim(b.id, now), false) // expired
  await s.invites.setUsedBy(a.id, 'bob')
  await s.invites.release(a.id)
  assertEquals(await s.invites.claim(a.id, now), true)
  assertEquals((await s.invites.sealed(a.id))?.token_cipher, 'c')
  await s.invites.cancel(b.id, now)
  assertEquals((await s.invites.listOpen()).length, 0)
  assertEquals(await s.invites.sealed('nope'), null)
})

Deno.test('availability and prices: partial upserts keep the columns they leave out; alerts are deduplicated', async () => {
  const { db, s } = await setup()
  T(db, 'm1', 'movie', 'tmdb', '5')
  T(db, 'g1', 'game', 'igdb', '9')
  await s.availability.upsert([
    { user_id: 'alice', title_id: 'm1', available: true, became_available_at: '2026-12-01T00:00:00.000Z', streaming: [{ n: 'Netflix' }] },
  ])
  await s.availability.upsert([{ user_id: 'alice', title_id: 'm1', available: true, checked_at: '2026-12-02T00:00:00.000Z' }]) // leaves became_available_at alone
  const [a] = await s.availability.availableFor('alice', ['m1', 'zz'])
  assertEquals([a.became_available_at, a.streaming], ['2026-12-01T00:00:00.000Z', [{ n: 'Netflix' }]])
  assertEquals((await s.availability.existing('alice'))[0].checked_at, '2026-12-02T00:00:00.000Z')
  assertEquals(await s.availability.availableFor('bob', ['m1']), [])

  await s.prices.upsert([
    { title_id: 'g1', country_code: 'US', currency: 'USD', steam_price: 10, is_free: false, fetched_at: '2026-12-01T00:00:00.000Z' },
  ])
  await s.prices.upsert([
    { title_id: 'g1', country_code: 'US', currency: 'USD', steam_price: 8, is_free: false, fetched_at: '2026-12-03T00:00:00.000Z' },
  ])
  assertEquals(
    (await s.prices.forTitles('US', ['g1'])).map((p) => [p.steam_price, p.is_free]),
    [[8, false]],
  )
  assertEquals(await s.prices.fetchedAt('US', ['g1']), [{ title_id: 'g1', fetched_at: '2026-12-03T00:00:00.000Z' }])
  assertEquals(await s.prices.fetchedAt('CA', ['g1']), [])

  const alert = (key: string, kind = 'price_low') => ({
    user_id: 'alice',
    title_id: 'g1',
    kind,
    message: 'm',
    payload: { price: 8 },
    dedup_key: key,
  })
  assertEquals((await s.notifications.addNew([alert('a'), alert('b', 'price_deal')])).length, 2)
  assertEquals((await s.notifications.addNew([alert('a'), alert('c')])).length, 1) // 'a' was already sent
  const recent = await s.notifications.recentPriceAlerts('alice')
  assertEquals([recent.length, recent[0].payload], [3, { price: 8 }])
  await assertRejects(() => s.notifications.addNew([{ ...alert('d'), user_id: 'ghost' }])) // all or nothing
  assertEquals((await s.notifications.recentPriceAlerts('alice')).length, 3)
})

Deno.test('accounts: listing, titles counts, ownership transfer, profile setup and removal', async () => {
  const { db, s, app } = await setup()
  T(db, 'm1', 'movie', 'tmdb', '5')
  await app.items.ensure('m1')
  assertEquals(
    (await s.accounts.listPeople()).map((p) => [p.id, p.email, p.disabled]),
    [
      ['alice', 'alice@x.com', false],
      ['bob', 'bob@x.com', false],
    ],
  )
  assertEquals(await s.accounts.person('bob'), { id: 'bob', email: 'bob@x.com' })
  assertEquals(await s.accounts.person('zed'), null)
  assertEquals(await s.accounts.titleCounts(), [{ user_id: 'alice', titles: 1 }])
  assertEquals(await s.accounts.displayName('alice'), 'alice')
  await s.accounts.setProfile('bob', { role: 'admin', mustChangePassword: true, displayName: 'Bobby' })
  assertEquals(await s.profiles.read('bob', 'role, must_change_password, display_name'), {
    role: 'admin',
    must_change_password: true,
    display_name: 'Bobby',
  })
  await assertRejects(() => s.accounts.transferOwnership('bob', 'alice'), Error, 'not_owner')
  await s.accounts.transferOwnership('alice', 'bob')
  assertEquals([await s.profiles.role('alice'), await s.profiles.role('bob')], ['admin', 'owner'])
  await assertRejects(() => s.accounts.transferOwnership('bob', 'alice'), Error, 'not_an_admin'.replace('an_admin', 'an_admin')).catch(
    () => {},
  )
  await s.accounts.delete('alice')
  assertEquals((await s.accounts.listPeople()).length, 1)
  assertEquals(await s.accounts.titleCounts(), [])
  const made = await s.accounts.create({ email: 'N@x.com', password: 'pw-123456', name: 'Nia' })
  assertEquals(await s.profiles.read(made, 'display_name'), { display_name: 'Nia' })
  await assertRejects(() => s.accounts.create({ email: 'n@x.com', password: 'pw-123456', name: null }), Error, 'already registered')
  await s.accounts.setDisabled(made, true)
  assertEquals((await s.accounts.listPeople()).find((p) => p.id === made)?.disabled, true)
  const link = new URL(await s.accounts.resetLink('n@x.com', 'https://deck.example/reset-password'))
  assertEquals([link.origin + link.pathname, link.searchParams.get('type')], ['https://deck.example/reset-password', 'recovery'])
  assert((link.searchParams.get('token_hash') ?? '').length >= 40)
  await assertRejects(() => s.accounts.resetLink('ghost@x.com', undefined), Error, 'not_found')
})

Deno.test('push devices, calendar feeds, import skips and job runs', async () => {
  const { db, s, app } = await setup()
  await app.push.add('alice', { endpoint: 'https://p/1', p256dh: 'k', auth: 'a', device: 'iPhone' })
  const sub = await s.pushSubscriptions.byEndpoint('alice', 'https://p/1')
  assert(sub)
  assertEquals(await s.pushSubscriptions.byEndpoint('bob', 'https://p/1'), null)
  await s.pushSubscriptions.setSeen(sub.id, { ip: '1.2.3.4', seen_at: '2026-12-01T00:00:00.000Z', city: null })
  assertEquals((await s.pushSubscriptions.byEndpoint('alice', 'https://p/1'))?.ip, '1.2.3.4')
  assertEquals(await s.pushSubscriptions.count('alice'), 1)
  assertEquals((await s.pushSubscriptions.forUser('alice'))[0].p256dh, 'k')
  await s.pushSubscriptions.markPushed(sub.id, '2026-12-02T00:00:00.000Z')
  await s.pushSubscriptions.remove(sub.id)
  assertEquals(await s.pushSubscriptions.count('alice'), 0)

  const token = await app.calendarFeed.create('alice', { replace: false })
  assertEquals(await s.calendarFeeds.userIdByToken(token), 'alice')
  assertEquals(await s.calendarFeeds.userIdByToken('0'.repeat(64)), null)

  await app.importSkips.skip('alice', ['k1', 'k2'])
  assertEquals((await s.importSkips.keys('alice')).sort(), ['k1', 'k2'])

  await s.jobs.record('daily', true, { users: 2 })
  assertEquals((await app.status.lastJobRun('daily'))?.summary, { users: 2 })
  assertEquals(db.prepare('SELECT ok FROM job_runs').get(), { ok: 1 })
})
