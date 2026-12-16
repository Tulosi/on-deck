import { assert, assertEquals, assertMatch, assertRejects, assertThrows } from 'jsr:@std/assert@1'
import type { DatabaseSync } from 'node:sqlite'
import { MigrationError, migrate, openDatabase } from './migrate.ts'
import { decodeRow, describeSchema, encodeValue } from './schema.ts'

const tmp = () => Deno.makeTempDirSync({ prefix: 'ondeck-db-' })
const fresh = async () => {
  const db = openDatabase(':memory:')
  await migrate(db)
  return db
}
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/
const one = <T>(db: DatabaseSync, sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as T

Deno.test('migrations: a fresh database reaches the latest version, and running again does nothing', async () => {
  const dir = tmp()
  const db = openDatabase(`${dir}/app.sqlite`)
  const first = await migrate(db, { backupDir: `${dir}/backups` })
  assertEquals(first.applied, ['0001_baseline', '0002_accounts'])
  assertEquals(first.backup, null, 'nothing to protect in a brand-new database')
  const second = await migrate(db, { backupDir: `${dir}/backups` })
  assertEquals(second, { applied: [], backup: null })
  assertEquals(
    Deno.statSync(dir).isDirectory && [...Deno.readDirSync(dir)].some((e) => e.name === 'backups'),
    false,
    'no backup folder made',
  )
  db.close()
})

Deno.test('migrations: a pending migration on a database with data takes a backup that opens; a failing one rolls back', async () => {
  const dir = tmp()
  const migrations = `${dir}/migrations`
  Deno.mkdirSync(migrations)
  Deno.writeTextFileSync(`${migrations}/0001_start.sql`, 'CREATE TABLE a (x INTEGER); INSERT INTO a VALUES (1);')
  const db = openDatabase(`${dir}/app.sqlite`)
  await migrate(db, { dir: migrations, backupDir: `${dir}/backups` })

  Deno.writeTextFileSync(`${migrations}/0002_more.sql`, 'CREATE TABLE b (y INTEGER); INSERT INTO a VALUES (2);')
  const ok = await migrate(db, { dir: migrations, backupDir: `${dir}/backups` })
  assertEquals(ok.applied, ['0002_more'])
  assert(ok.backup)
  const copy = openDatabase(ok.backup)
  assertEquals(one<{ n: number }>(copy, 'SELECT count(*) AS n FROM a').n, 1, 'the backup is from before 0002')
  copy.close()

  Deno.writeTextFileSync(
    `${migrations}/0003_bad.sql`,
    'CREATE TABLE c (z INTEGER); INSERT INTO a VALUES (3); INSERT INTO missing VALUES (1);',
  )
  const err = await assertRejects(() => migrate(db, { dir: migrations, backupDir: `${dir}/backups` }), MigrationError)
  assertEquals(err.version, '0003_bad')
  assert(err.backup && Deno.statSync(err.backup).isFile, 'the backup is kept')
  assertEquals(one<{ n: number }>(db, 'SELECT count(*) AS n FROM a').n, 2, 'the failed migration changed nothing')
  assertEquals(one<{ n: number }>(db, "SELECT count(*) AS n FROM sqlite_master WHERE name = 'c'").n, 0)
  assertEquals(one<{ n: number }>(db, 'SELECT count(*) AS n FROM schema_migrations').n, 2)
  db.close()
})

Deno.test('migrations: only the newest backups are kept, and a database from a newer version is refused', async () => {
  const dir = tmp()
  const migrations = `${dir}/migrations`
  Deno.mkdirSync(migrations)
  Deno.writeTextFileSync(`${migrations}/0001_a.sql`, 'CREATE TABLE a (x);')
  const db = openDatabase(`${dir}/app.sqlite`)
  await migrate(db, { dir: migrations, backupDir: `${dir}/backups`, keep: 2 })
  for (let i = 2; i <= 5; i++) {
    Deno.writeTextFileSync(`${migrations}/000${i}_n.sql`, `CREATE TABLE t${i} (x);`)
    await migrate(db, { dir: migrations, backupDir: `${dir}/backups`, keep: 2 })
  }
  assertEquals([...Deno.readDirSync(`${dir}/backups`)].length, 2)
  Deno.removeSync(`${migrations}/0005_n.sql`)
  await assertRejects(() => migrate(db, { dir: migrations, backupDir: `${dir}/backups` }), Error, 'newer version')
  db.close()
})

Deno.test('schema: a new account gets a profile, and the first account is the owner', async () => {
  const db = await fresh()
  db.prepare("INSERT INTO users (email, password_hash) VALUES ('first@example.com', 'x')").run()
  db.prepare("INSERT INTO users (email, password_hash) VALUES ('second@example.com', 'x')").run()
  const rows = db.prepare('SELECT display_name, role FROM profiles ORDER BY created_at, display_name').all() as {
    display_name: string
    role: string
  }[]
  assertEquals(rows.find((r) => r.display_name === 'first')?.role, 'owner')
  assertEquals(rows.find((r) => r.display_name === 'second')?.role, 'member')
})

Deno.test('schema: foreign keys are on (deleting an account removes its library), and there can be only one owner', async () => {
  const db = await fresh()
  db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('u1', 'a@example.com', 'x')").run()
  db.prepare("INSERT INTO titles (id, media_type, source, source_id, title) VALUES ('t1', 'game', 'igdb', '1', 'G')").run()
  db.prepare("INSERT INTO user_items (user_id, title_id) VALUES ('u1', 't1')").run()
  assertEquals(one<{ n: number }>(db, 'SELECT count(*) AS n FROM user_items').n, 1)
  db.prepare("DELETE FROM users WHERE id = 'u1'").run()
  assertEquals(one<{ n: number }>(db, 'SELECT count(*) AS n FROM user_items').n, 0)
  assertEquals(one<{ n: number }>(db, 'SELECT count(*) AS n FROM profiles').n, 0)
  db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('u2', 'b@example.com', 'x')").run()
  db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('u3', 'c@example.com', 'x')").run()
  assertThrows(() => db.prepare("UPDATE profiles SET role = 'owner' WHERE user_id = 'u3'").run(), Error, 'UNIQUE')
})

Deno.test('schema: ids, tokens and timestamps are in the shapes the app expects', async () => {
  const db = await fresh()
  db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('u1', 'a@example.com', 'x')").run()
  const u = one<{ id: string; created_at: string }>(db, "SELECT id, created_at FROM users WHERE id = 'u1'")
  assertMatch(u.created_at, ISO)
  db.prepare("INSERT INTO collections (user_id, name) VALUES ('u1', 'c')").run()
  const c = one<{ id: string; created_at: string }>(db, 'SELECT id, created_at FROM collections')
  assertMatch(c.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assertMatch(c.created_at, ISO)
  db.prepare("INSERT INTO share_links (user_id) VALUES ('u1')").run()
  assertMatch(one<{ token: string }>(db, 'SELECT token FROM share_links').token, /^[0-9a-f]{32}$/)
  db.prepare("INSERT INTO calendar_feeds (user_id) VALUES ('u1')").run()
  assertMatch(one<{ token: string }>(db, 'SELECT token FROM calendar_feeds').token, /^[0-9a-f]{64}$/)
})

Deno.test('schema: user_id has no default (the API must supply it), and bad enum values are refused', async () => {
  const db = await fresh()
  db.prepare("INSERT INTO titles (id, media_type, source, source_id, title) VALUES ('t1', 'game', 'igdb', '1', 'G')").run()
  assertThrows(() => db.prepare("INSERT INTO user_items (title_id) VALUES ('t1')").run(), Error, 'NOT NULL')
  db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('u1', 'a@example.com', 'x')").run()
  assertThrows(() => db.prepare("INSERT INTO user_items (user_id, title_id, progress) VALUES ('u1', 't1', 'nope')").run(), Error, 'CHECK')
  db.prepare("INSERT INTO user_items (user_id, title_id, progress) VALUES ('u1', 't1', 'caught_up')").run()
})

Deno.test('schema: updated_at and last_activity_at are stamped the way the hosted triggers do', async () => {
  const db = await fresh()
  db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('u1', 'a@example.com', 'x')").run()
  db.prepare("INSERT INTO titles (id, media_type, source, source_id, title) VALUES ('t1', 'tv', 'tmdb', '1', 'Show')").run()
  db.prepare("INSERT INTO user_items (id, user_id, title_id) VALUES ('i1', 'u1', 't1')").run()
  const row = () =>
    one<{ updated_at: string; last_activity_at: string | null; created_at: string }>(
      db,
      "SELECT updated_at, last_activity_at, created_at FROM user_items WHERE id = 'i1'",
    )
  const inserted = row()
  assertMatch(inserted.last_activity_at ?? '', ISO)
  await new Promise((r) => setTimeout(r, 15))

  // A note changes updated_at but not last activity.
  db.prepare("UPDATE user_items SET notes = 'hi' WHERE id = 'i1'").run()
  const noted = row()
  assert(noted.updated_at > inserted.updated_at)
  assertEquals(noted.last_activity_at, inserted.last_activity_at)
  await new Promise((r) => setTimeout(r, 15))

  // A change of progress stamps last activity.
  db.prepare("UPDATE user_items SET progress = 'in_progress' WHERE id = 'i1'").run()
  const moved = row()
  assert((moved.last_activity_at ?? '') > (noted.last_activity_at ?? ''))

  // A Plex sync (plex_checked_at set in the same write) leaves it alone.
  const before = moved.last_activity_at
  await new Promise((r) => setTimeout(r, 15))
  db.prepare("UPDATE user_items SET current_episode = 4, plex_checked_at = '2026-12-15T00:00:00.000Z' WHERE id = 'i1'").run()
  assertEquals(row().last_activity_at, before)

  // Steam last played can only move it later.
  db.prepare("UPDATE user_items SET steam_last_played = '2031-01-01T00:00:00.000Z' WHERE id = 'i1'").run()
  assertEquals(row().last_activity_at, '2031-01-01T00:00:00.000Z')
  db.prepare("UPDATE user_items SET steam_last_played = '2020-01-01T00:00:00.000Z' WHERE id = 'i1'").run()
  assertEquals(row().last_activity_at, '2031-01-01T00:00:00.000Z')
})

Deno.test('schema map: booleans and JSON are told apart from the declared types, and round-trip', async () => {
  const db = await fresh()
  const map = describeSchema(db)
  assertEquals(map.user_items.owned, 'bool')
  assertEquals(map.user_items.past_completions, 'json')
  assertEquals(map.user_items.current_season, 'int')
  assertEquals(map.game_prices.steam_price, 'real')
  assertEquals(map.titles.title, 'text')
  assertEquals(Object.keys(map).length, 24, '21 app tables, sessions, reset_tokens and schema_migrations')
  const row = decodeRow(map.user_items, {
    owned: 1,
    favourite: 0,
    past_completions: '["2026-01-01T00:00:00.000Z"]',
    notes: null,
    current_season: 2,
  })
  assertEquals(row, { owned: true, favourite: false, past_completions: ['2026-01-01T00:00:00.000Z'], notes: null, current_season: 2 })
  assertEquals(encodeValue('bool', true), 1)
  assertEquals(encodeValue('json', { a: 1 }), '{"a":1}')
  assertEquals(encodeValue('text', undefined), null)
})
