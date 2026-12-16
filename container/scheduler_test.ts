// The in-process scheduler (scheduler.ts) and the key-shop refresh it runs (keyshop.ts).
import { assert, assertEquals } from 'jsr:@std/assert@1'
import { migrate, openDatabase } from './db/migrate.ts'
import { createScheduler, type Job } from './scheduler.ts'
import { ggdeals, refreshKeyshop } from './keyshop.ts'

async function newDb() {
  const db = openDatabase(':memory:')
  await migrate(db)
  return db
}
const HOUR = 3_600_000
const quiet = { log: () => {}, startDelayMs: 10 * HOUR }
const runsOf = (db: ReturnType<typeof openDatabase>, job: string) =>
  db.prepare('SELECT ok, summary FROM job_runs WHERE job = ? ORDER BY id').all(job) as { ok: number; summary: string }[]

Deno.test('scheduler: a job that has never run starts at once, and not again until its interval is up', async () => {
  const db = await newDb()
  let t = Date.parse('2026-12-16T10:00:00Z')
  let calls = 0
  const job: Job = { name: 'x', everyMs: 3 * HOUR, run: () => Promise.resolve({ n: ++calls }) }
  const s = createScheduler(db, [job], { ...quiet, now: () => t })
  assertEquals(await s.tick(), ['x'])
  assertEquals(await s.tick(), [])
  t += 3 * HOUR - 1000
  assertEquals(await s.tick(), [])
  t += 2000
  // The recorded time is the database's clock, so move the stored run back instead of waiting.
  db.exec("UPDATE job_runs SET ran_at = strftime('%Y-%m-%dT%H:%M:%fZ', '2026-12-16T10:00:00Z')")
  assertEquals(await s.tick(), ['x'])
  assertEquals(calls, 2)
  assertEquals(runsOf(db, 'x').length, 2)
  s.stop()
})

Deno.test('scheduler: a restart does not run a job that ran recently', async () => {
  const db = await newDb()
  const now = () => Date.now()
  let calls = 0
  const job: Job = { name: 'x', everyMs: HOUR, run: () => Promise.resolve({ n: ++calls }) }
  await createScheduler(db, [job], { ...quiet, now }).tick()
  const again = createScheduler(db, [job], { ...quiet, now })
  assertEquals(await again.tick(), [])
  assertEquals(calls, 1)
})

Deno.test('scheduler: a failure is recorded and retried after a third of the interval, not the whole', async () => {
  const db = await newDb()
  let calls = 0
  const job: Job = {
    name: 'x',
    everyMs: 6 * HOUR,
    run: () => (++calls === 1 ? Promise.reject(new Error('no answer')) : Promise.resolve({ ok: true })),
  }
  const base = Date.now()
  let t = base
  const s = createScheduler(db, [job], { ...quiet, now: () => t })
  await s.tick()
  assertEquals(runsOf(db, 'x')[0].ok, 0)
  assert(runsOf(db, 'x')[0].summary.includes('no answer'))
  t = base + 1 * HOUR
  assertEquals(await s.tick(), [])
  t = base + 2 * HOUR + 1000
  assertEquals(await s.tick(), ['x'])
  assertEquals(
    runsOf(db, 'x').map((r) => r.ok),
    [0, 1],
  )
})

Deno.test('scheduler: a skipped job (null) records nothing and is asked again on the next tick', async () => {
  const db = await newDb()
  let ready = false
  const job: Job = { name: 'x', everyMs: HOUR, run: () => Promise.resolve(ready ? { done: true } : null) }
  const s = createScheduler(db, [job], { ...quiet })
  assertEquals(await s.tick(), ['x'])
  assertEquals(runsOf(db, 'x').length, 0)
  ready = true
  assertEquals(await s.tick(), ['x'])
  assertEquals(runsOf(db, 'x').length, 1)
})

Deno.test('scheduler: a job that records itself is not recorded twice, and one job never overlaps itself', async () => {
  const db = await newDb()
  let release: () => void = () => {}
  const gate = new Promise<void>((r) => (release = r))
  let calls = 0
  const job: Job = {
    name: 'slow',
    everyMs: HOUR,
    recordsItself: true,
    run: async () => {
      calls++
      await gate
      return {}
    },
  }
  const s = createScheduler(db, [job], { ...quiet })
  const first = s.tick()
  assertEquals(await s.tick(), [])
  release()
  await first
  assertEquals(calls, 1)
  assertEquals(runsOf(db, 'slow').length, 0)
})

const body = (data: Record<string, unknown>) => new Response(JSON.stringify({ data }), { status: 200 })

Deno.test('keyshop: gg.deals is asked in batches of 100, and its answer read into prices', async () => {
  const asked: string[] = []
  const ids = Array.from({ length: 150 }, (_, i) => String(1000 + i))
  const fake = ((url: string) => {
    asked.push(url)
    const list = new URL(url).searchParams.get('ids')!.split(',')
    return Promise.resolve(
      body(
        Object.fromEntries(
          list.map((id) => [id, { url: `https://gg.deals/${id}`, prices: { currentKeyshops: '9.5', historicalKeyshops: 5 } }]),
        ),
      ),
    )
  }) as unknown as typeof fetch
  const out = await ggdeals(ids, 'CA', 'k', fake)
  assertEquals(asked.length, 2)
  assert(asked[0].includes('region=ca'))
  assertEquals(out.get('1149')?.keyshop_price, 9.5)
  assertEquals(out.get('1000')?.keyshop_low, 5)
})

Deno.test('keyshop: a 5xx is retried, a 4xx is not', async () => {
  let n = 0
  const flaky = (() => Promise.resolve(++n < 3 ? new Response('', { status: 502 }) : body({}))) as unknown as typeof fetch
  await ggdeals(['1'], 'US', 'k', flaky, () => Promise.resolve())
  assertEquals(n, 3)
  let m = 0
  const bad = (() => (m++, Promise.resolve(new Response('', { status: 401 })))) as unknown as typeof fetch
  let failed = false
  await ggdeals(['1'], 'US', 'k', bad, () => Promise.resolve()).catch(() => (failed = true))
  assert(failed)
  assertEquals(m, 1)
})

Deno.test('keyshop: only existing price rows of non-free Steam games are updated, and a game gg.deals lacks is cleared', async () => {
  const db = await newDb()
  const title = (id: string, ext: string) =>
    db
      .prepare("INSERT INTO titles (id, media_type, source, source_id, title, external_ids) VALUES (?, 'game', 'igdb', ?, ?, ?)")
      .run(id, id, id, ext)
  title('a', '{"steam_appid": 111}')
  title('b', '{"steam_appid": 222}')
  title('c', '{}')
  const price = (id: string, free = 0) =>
    db
      .prepare("INSERT INTO game_prices (title_id, country_code, currency, is_free, keyshop_price) VALUES (?, 'CA', 'CAD', ?, 99)")
      .run(id, free)
  price('a')
  price('b')
  price('c')
  const fake = (() =>
    Promise.resolve(body({ '111': { url: 'u', prices: { currentKeyshops: 7, historicalKeyshops: 4 } } }))) as unknown as typeof fetch
  const r = await refreshKeyshop(db, 'k', fake)
  assertEquals(r, { updated: 2, countries: 1 })
  const get = (id: string) => db.prepare('SELECT keyshop_price, keyshop_low, keyshop_url FROM game_prices WHERE title_id = ?').get(id)
  assertEquals({ ...get('a') }, { keyshop_price: 7, keyshop_low: 4, keyshop_url: 'u' })
  assertEquals({ ...get('b') }, { keyshop_price: null, keyshop_low: null, keyshop_url: null })
  assertEquals(get('c')?.keyshop_price, 99)
  assertEquals((db.prepare('SELECT COUNT(*) AS n FROM game_prices').get() as { n: number }).n, 3)
})
