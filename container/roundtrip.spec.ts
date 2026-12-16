// The hosted → self-host move: a backup file made by the hosted site is brought into the self-hosted (SQLite) data
// layer by the app's real import code (src/lib/backup.ts), and a self-hosted library exports back out the same way.
//
// Runs under Vitest, not Deno (it drives the browser-side backup code), and sits outside `src` so the app's type check
// doesn't need Node's types. The database is the real driver and the real migrations; only the title look-up is
// stubbed (on a real server it calls TMDB / IGDB / Hardcover with the owner's keys).
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createSqliteData } from './data/sqlite.ts'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('../src/lib/data/index.ts', () => ({
  get data() {
    return holder.db
  },
}))

const { buildExport, importExport, readExport, EXPORT_FORMAT } = await import('../src/lib/backup.ts')

const migration = (name: string) => readFileSync(new URL(`./db/migrations/${name}.sql`, import.meta.url), 'utf8')

/** A fresh self-hosted database with one account, and the data layer the app would get for that account. */
function server(lookup: (fn: string, body: Record<string, unknown>) => { title?: Record<string, unknown> } | null) {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  db.exec(migration('0001_baseline'))
  db.exec(migration('0002_accounts'))
  db.prepare('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)').run('owner', 'owner@example.com', 'x')
  const layer = createSqliteData(db, 'owner')
  const calls: { fn: string; body: Record<string, unknown> }[] = []
  const data = {
    ...layer,
    functions: {
      // Stands in for the tmdb / igdb / hardcover functions: they create the shared title and return it.
      invoke: async (fn: string, body: Record<string, unknown>) => {
        calls.push({ fn, body })
        const t = lookup(fn, body)?.title
        if (!t) return { data: null, error: { message: 'not set up' } }
        db.prepare('INSERT INTO titles (media_type, source, source_id, title, year) VALUES (?, ?, ?, ?, ?)').run(
          t.media_type as string,
          t.source as string,
          String(t.source_id),
          t.title as string,
          (t.year as number) ?? null,
        )
        const row = db.prepare('SELECT id FROM titles WHERE source = ? AND source_id = ?').get(t.source as string, String(t.source_id)) as {
          id: string
        }
        return { data: { title: { id: row.id } }, error: null }
      },
    },
  }
  return { db, data, calls }
}

const known: Record<string, { media_type: string; source: string; source_id: string; title: string; year: number }> = {
  'tmdb:tv:136315': { media_type: 'tv', source: 'tmdb', source_id: '136315', title: 'Silo', year: 2023 },
  'tmdb:movie:438631': { media_type: 'movie', source: 'tmdb', source_id: '438631', title: 'Dune', year: 2021 },
  'igdb:game:113112': { media_type: 'game', source: 'igdb', source_id: '113112', title: 'Hades', year: 2020 },
  'hardcover:book:7': { media_type: 'book', source: 'hardcover', source_id: '7', title: 'Piranesi', year: 2020 },
}
const lookup = (fn: string, body: Record<string, unknown>) => {
  if (fn === 'tmdb')
    return known[`tmdb:${body.mediaType}:${body.tmdbId}`] ? { title: known[`tmdb:${body.mediaType}:${body.tmdbId}`] } : null
  if (fn === 'igdb') return known[`igdb:game:${body.igdbId}`] ? { title: known[`igdb:game:${body.igdbId}`] } : null
  if (fn === 'hardcover') return known[`hardcover:book:${body.hardcoverId}`] ? { title: known[`hardcover:book:${body.hardcoverId}`] } : null
  return null
}

// What the hosted site's Settings → Backup writes: Postgres values (real booleans, numbers, arrays, objects).
const hostedFile = {
  format: EXPORT_FORMAT,
  version: 1,
  exported_at: '2026-12-15T10:00:00.000Z',
  settings: {
    country_code: 'CA',
    currency: 'CAD',
    streaming_services: ['Netflix', 'Apple TV+'],
    card_chips: { score: true },
    alert_settings: {},
    nav_layout: {},
  },
  items: [
    {
      progress: 'in_progress',
      current_season: 2,
      current_episode: 4,
      favourite: true,
      priority: 'medium',
      notes: 'Slow burn.',
      owned: false,
      season_overrides: { '1': { watched: 10 } },
      started_at: '2026-11-01T20:00:00.000Z',
      created_at: '2026-10-30T12:00:00.000Z',
      history: [
        {
          kind: 'started',
          at: '2026-11-01T20:00:00.000Z',
          verdict: null,
          favourite: false,
          rated_at: null,
          note: null,
          detail: {},
          source: 'app',
        },
      ],
      title: { media_type: 'tv', source: 'tmdb', source_id: '136315', title: 'Silo', year: 2023 },
    },
    {
      progress: 'completed',
      verdict: 'liked',
      completed_at: '2026-09-02T22:00:00.000Z',
      past_completions: ['2024-05-01T00:00:00.000Z'],
      history: [
        {
          kind: 'finished',
          at: '2026-09-02T22:00:00.000Z',
          verdict: 'liked',
          favourite: false,
          rated_at: '2026-09-02T22:05:00.000Z',
          note: 'Great',
          detail: {},
          source: 'manual',
        },
      ],
      title: { media_type: 'movie', source: 'tmdb', source_id: '438631', title: 'Dune', year: 2021 },
    },
    {
      progress: 'wanted',
      owned: true,
      title: { media_type: 'game', source: 'igdb', source_id: '113112', title: 'Hades', year: 2020 },
    },
    {
      progress: 'in_progress',
      reading: { page: 120, pages: 272 },
      title: { media_type: 'book', source: 'hardcover', source_id: '7', title: 'Piranesi', year: 2020 },
    },
  ],
  collections: [
    {
      name: 'Slow weekend',
      description: 'Nothing loud.',
      rules: null,
      items: [
        { media_type: 'movie', source: 'tmdb', source_id: '438631', title: 'Dune', year: 2021 },
        { media_type: 'tv', source: 'tmdb', source_id: '136315', title: 'Silo', year: 2023 },
      ],
    },
  ],
}

let s: ReturnType<typeof server>
beforeEach(() => {
  s = server(lookup)
  holder.db = s.data
})

const file = (obj: unknown) => new File([JSON.stringify(obj)], 'backup.json', { type: 'application/json' })

describe('a hosted backup brought into the self-hosted data layer', () => {
  it('adds every title with its tracking, history, collections and settings', async () => {
    const parsed = await readExport(file(hostedFile))
    const report = await importExport('owner', parsed, { replaceSettings: true })
    expect(report.failed).toEqual([])
    expect(report.added).toBe(4)
    expect(report.wasEmpty).toBe(true)
    expect(report.collectionsCreated).toBe(1)
    expect(report.settingsApplied).toBe(true)
    // Each title was looked up once, from its own source.
    expect(s.calls.map((c) => c.fn).sort()).toEqual(['hardcover', 'igdb', 'tmdb', 'tmdb'])

    const rows = await s.data.items.exportRows(
      'progress, current_season, current_episode, favourite, priority, notes, owned, verdict, season_overrides, past_completions, reading, started_at, completed_at, created_at',
      'kind, at, verdict, favourite, rated_at, note, detail, source',
    )
    const byTitle = new Map(rows.map((r) => [(r.title as { title: string }).title, r as Record<string, unknown>]))
    const silo = byTitle.get('Silo')!
    expect(silo).toMatchObject({
      progress: 'in_progress',
      current_season: 2,
      current_episode: 4,
      favourite: true,
      priority: 'medium',
      notes: 'Slow burn.',
      season_overrides: { '1': { watched: 10 } },
      started_at: '2026-11-01T20:00:00.000Z',
      created_at: '2026-10-30T12:00:00.000Z',
    })
    // The file's history replaces what adding the title logged.
    expect((silo.history as { kind: string }[]).map((h) => h.kind)).toEqual(['started'])
    const dune = byTitle.get('Dune')!
    expect(dune).toMatchObject({ progress: 'completed', verdict: 'liked', past_completions: ['2024-05-01T00:00:00.000Z'] })
    expect((dune.history as { note: string; source: string }[])[0]).toMatchObject({ note: 'Great', source: 'manual' })
    expect(byTitle.get('Hades')).toMatchObject({ owned: true })
    expect(byTitle.get('Piranesi')).toMatchObject({ reading: { page: 120, pages: 272 } })

    const cols = (await s.data.collections.exportRows()) as unknown as {
      name: string
      description: string
      collection_items: { position: number }[]
    }[]
    expect(cols).toHaveLength(1)
    expect(cols[0]).toMatchObject({ name: 'Slow weekend', description: 'Nothing loud.' })
    expect(cols[0].collection_items).toHaveLength(2)

    const settings = (await s.data.profile.read('owner', 'country_code, currency, streaming_services')) as Record<string, unknown>
    expect(settings).toMatchObject({ country_code: 'CA', currency: 'CAD', streaming_services: ['Netflix', 'Apple TV+'] })
  })

  it('exports back out to the same file (a round trip loses nothing)', async () => {
    await importExport('owner', await readExport(file(hostedFile)), { replaceSettings: true })
    const back = await buildExport('owner')
    const key = (t: { media_type: string; source: string; source_id: string }) => `${t.media_type}:${t.source}:${t.source_id}`
    expect(back.items.map((i) => key(i.title)).sort()).toEqual(hostedFile.items.map((i) => key(i.title)).sort())
    const silo = back.items.find((i) => i.title.title === 'Silo')!
    expect(silo).toMatchObject({ progress: 'in_progress', current_season: 2, favourite: true, notes: 'Slow burn.' })
    expect(back.collections[0].items.map((r) => r.title)).toEqual(['Dune', 'Silo'])
    expect(back.settings).toMatchObject({ country_code: 'CA', currency: 'CAD' })

    // ...and that second file brought into a different, empty server gives the same library.
    const other = server(lookup)
    holder.db = other.data
    const report = await importExport('owner', await readExport(file(back)), { replaceSettings: true })
    expect(report.failed).toEqual([])
    expect(report.added).toBe(4)
  })

  it('merging twice adds nothing the second time', async () => {
    const parsed = await readExport(file(hostedFile))
    await importExport('owner', parsed, { replaceSettings: false })
    const again = await importExport('owner', parsed, { replaceSettings: false })
    expect(again.added).toBe(0)
    expect(again.alreadyHad).toBe(4)
    expect(again.failed).toEqual([])
  })

  it('a server without its keys reports each title it could not fetch, and adds the rest', async () => {
    // Games need IGDB's keys, which this server has not been given.
    s = server((fn, body) => (fn === 'igdb' ? null : lookup(fn, body)))
    holder.db = s.data
    const report = await importExport('owner', await readExport(file(hostedFile)), { replaceSettings: false })
    expect(report.added).toBe(3)
    expect(report.failed.map((f) => f.title)).toEqual(['Hades'])
  })

  it('says why when the server has no key for a title’s source', async () => {
    const inner = s.data.functions.invoke
    s.data.functions.invoke = async (fn, body) =>
      fn === 'igdb'
        ? { data: null, error: { message: 'x', context: new Response(JSON.stringify({ error: 'not_set_up_games' }), { status: 503 }) } }
        : inner(fn, body)
    const report = await importExport('owner', await readExport(file(hostedFile)), { replaceSettings: false })
    expect(report.failed).toEqual([{ title: 'Hades', reason: 'Game search isn’t set up on this server yet.' }])
  })
})
