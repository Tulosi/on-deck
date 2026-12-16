// The self-host data driver (Stage 2c of docs/SELFHOST-PLAN.md): every operation of the app's data layer
// (src/lib/data/types.ts) over SQLite. The hosted driver (src/lib/data/supabaseDriver.ts) is the same operations
// over Supabase; the contract tests in contract_test.ts pin the behaviour both must show.
//
// One driver is made per signed-in person: `createSqliteData(db, userId)`. Row Level Security's job on the hosted side
// (a person sees and changes only their own rows) is done here by scoping every query to `userId`, and by checking
// that any library item or collection a write names belongs to that person. History entries (the hosted
// `log_history` trigger) are written in code, inside the same transaction as the change that causes them.
import type { DatabaseSync } from 'node:sqlite'
import { decodeRow, describeSchema, encodeValue, type ColumnKind, type SchemaMap } from '../db/schema.ts'
import type { DataLayer, RawRow } from '../../src/lib/data/types.ts'

/** Everything the driver supplies; sign-in (`auth`) and the server-side functions are the container's own (api.ts). */
export type SqliteData = Omit<DataLayer, 'auth' | 'functions'>

export class Forbidden extends Error {
  constructor(message = 'forbidden') {
    super(message)
    this.name = 'Forbidden'
  }
}

const schemas = new WeakMap<DatabaseSync, SchemaMap>()
const schemaOf = (db: DatabaseSync) => {
  let s = schemas.get(db)
  if (!s) schemas.set(db, (s = describeSchema(db)))
  return s
}

const nowIso = () => new Date().toISOString()
const marks = (n: number) => Array.from({ length: n }, () => '?').join(', ')
type Param = string | number | null
const chunks = <T>(xs: T[], size = 500) => Array.from({ length: Math.ceil(xs.length / size) }, (_, i) => xs.slice(i * size, (i + 1) * size))

const TITLE_COLUMNS = [
  'id',
  'media_type',
  'source',
  'source_id',
  'title',
  'year',
  'cover_url',
  'backdrop_url',
  'genres',
  'ratings',
  'metadata',
  'external_ids',
  'release_date',
  'refreshed_at',
]
const AVAILABILITY_COLUMNS = [
  'title_id',
  'plex_status',
  'jellyfin_status',
  'plex_link',
  'jellyfin_link',
  'streaming',
  'available',
  'became_available_at',
  'checked_at',
]
const NOTIFICATION_COLUMNS = ['id', 'title_id', 'kind', 'message', 'created_at', 'read_at', 'cleared_at', 'payload']
const SHARE_COLUMNS = ['id', 'token', 'media_type', 'collection_id', 'view', 'expires_at', 'created_at']
const HISTORY_COLUMNS = ['id', 'item_id', 'kind', 'at', 'verdict', 'favourite', 'rated_at', 'note', 'detail', 'source']
// Columns a person may not set on their own rows.
const ITEM_LOCKED = new Set(['id', 'user_id', 'title_id', 'created_at', 'updated_at'])
const HISTORY_WRITABLE = new Set(['kind', 'at', 'verdict', 'favourite', 'rated_at', 'note', 'detail', 'source', 'item_id'])
const COLLECTION_WRITABLE = new Set(['name', 'description', 'rules'])

export function createSqliteData(db: DatabaseSync, userId: string): SqliteData {
  const kinds = schemaOf(db)
  const run = (sql: string, ...params: Param[]) => db.prepare(sql).run(...params)
  const all = <T = RawRow>(sql: string, ...params: Param[]) => db.prepare(sql).all(...params) as T[]
  const get = <T = RawRow>(sql: string, ...params: Param[]) => (db.prepare(sql).get(...params) as T | undefined) ?? null
  const tx = <T>(fn: () => T): T => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const out = fn()
      db.exec('COMMIT')
      return out
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }
  const decode = (table: string, row: RawRow) => decodeRow(kinds[table], row)
  const decodeAll = (table: string, rows: RawRow[]) => rows.map((r) => decode(table, r))
  /** Checks each name is a real column of `table` (so a column list from the app can't smuggle in SQL). */
  const columns = (table: string, names: string[]) => {
    for (const c of names) if (!(c in kinds[table])) throw new Error(`unknown_column:${table}.${c}`)
    return names.map((c) => `"${c}"`).join(', ')
  }
  const split = (list: string) =>
    list
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean)
  const encode = (table: string, col: string, v: unknown) => encodeValue(kinds[table][col] as ColumnKind | undefined, v) as Param

  /** `UPDATE table SET <patch> WHERE <where>`, with every column checked and every value encoded. */
  const updateRows = (table: string, patch: Record<string, unknown>, where: string, params: Param[], locked: Set<string> = new Set()) => {
    const keys = Object.keys(patch).filter((k) => patch[k] !== undefined)
    if (keys.length === 0) return 0
    for (const k of keys) if (locked.has(k)) throw new Forbidden(`column_not_writable:${k}`)
    const sets = columns(table, keys)
      .split(', ')
      .map((c) => `${c} = ?`)
      .join(', ')
    const result = run(`UPDATE ${table} SET ${sets} WHERE ${where}`, ...keys.map((k) => encode(table, k, patch[k])), ...params)
    return Number(result.changes)
  }
  const insertRow = (table: string, row: Record<string, unknown>, orIgnore = false) => {
    const keys = Object.keys(row).filter((k) => row[k] !== undefined)
    const result = run(
      // Only a duplicate is skipped: a value the table rejects (a bad status, say) must still fail, as it does hosted,
      // where the import then lists the titles it couldn't add. `OR IGNORE` would drop those rows without a word.
      `INSERT INTO ${table} (${columns(table, keys)}) VALUES (${marks(keys.length)})${orIgnore ? ' ON CONFLICT DO NOTHING' : ''}`,
      ...keys.map((k) => encode(table, k, row[k])),
    )
    return Number(result.changes)
  }

  const ownsItem = (id: string) => !!get('SELECT 1 FROM user_items WHERE id = ? AND user_id = ?', id, userId)
  const ownsCollection = (id: string) => !!get('SELECT 1 FROM collections WHERE id = ? AND user_id = ?', id, userId)
  const needItem = (id: string) => {
    if (!ownsItem(id)) throw new Forbidden('not_your_item')
  }
  const needCollection = (id: string) => {
    if (!ownsCollection(id)) throw new Forbidden('not_your_collection')
  }
  const own = (id: string) => {
    if (id !== userId) throw new Forbidden('not_you')
  }

  // ── History: what the hosted `log_history` trigger does, in code ────────────────────────────────────────────────
  const KIND_OF: Record<string, string> = {
    in_progress: 'started',
    completed: 'finished',
    stalled: 'stalled',
    dropped: 'dropped',
    caught_up: 'caught_up',
  }
  const logHistory = (before: RawRow | null, after: RawRow) => {
    const id = after.id as string
    if (before) {
      if (after.progress !== 'wanted' && (after.verdict !== before.verdict || after.favourite !== before.favourite)) {
        const none = after.verdict === null && !after.favourite
        run(
          `UPDATE history_entries SET verdict = ?, favourite = ?, rated_at = ? WHERE id = (
             SELECT h.id FROM history_entries h WHERE h.item_id = ? AND (? <> 'completed' OR h.kind = 'finished') ORDER BY h.at DESC LIMIT 1)`,
          (after.verdict as string | null) ?? null,
          after.favourite ? 1 : 0,
          none ? null : nowIso(),
          id,
          after.progress as string,
        )
      }
      if (after.progress === before.progress) return
      const oldKind = KIND_OF[before.progress as string] ?? ''
      run(
        `DELETE FROM history_entries WHERE item_id = ? AND source = 'app' AND created_at > ? AND kind = ?`,
        id,
        new Date(Date.now() - 10 * 60_000).toISOString(),
        oldKind,
      )
    }
    const kind = KIND_OF[after.progress as string]
    if (!kind || (before && kind === 'started' && before.progress === 'stalled')) return
    const at =
      kind === 'started'
        ? ((after.started_at as string | null) ?? nowIso())
        : kind === 'finished'
          ? ((after.completed_at as string | null) ?? nowIso())
          : kind === 'stalled'
            ? ((after.stalled_at as string | null) ?? nowIso())
            : nowIso()
    const finished = kind === 'finished'
    let ratedAt: string | null = null
    if (finished && (after.verdict !== null || after.favourite)) {
      const prior = get<{ rated_at: string | null }>(
        `SELECT h.rated_at FROM history_entries h WHERE h.item_id = ? AND h.verdict IS ? AND h.favourite = ?
           AND h.at > coalesce((SELECT max(f.at) FROM history_entries f WHERE f.item_id = ? AND f.kind = 'finished'), '')
         ORDER BY h.at DESC LIMIT 1`,
        id,
        (after.verdict as string | null) ?? null,
        after.favourite ? 1 : 0,
        id,
      )
      ratedAt = prior?.rated_at ?? nowIso()
    }
    const reading = after.reading as { on?: boolean; page?: number } | null
    const detail =
      kind === 'caught_up' && after.current_season !== null && after.current_season !== undefined
        ? { season: after.current_season }
        : kind === 'stalled' && reading?.on && typeof reading.page === 'number'
          ? { page: reading.page }
          : {}
    run(
      `INSERT INTO history_entries (user_id, item_id, kind, at, verdict, favourite, rated_at, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      after.user_id as string,
      id,
      kind,
      at,
      finished ? ((after.verdict as string | null) ?? null) : null,
      finished && after.favourite ? 1 : 0,
      ratedAt,
      JSON.stringify(detail),
    )
  }
  const itemRow = (id: string) => {
    const r = get('SELECT * FROM user_items WHERE id = ?', id)
    return r ? decode('user_items', r) : null
  }
  /** Adds a library item (and its history entry, as the hosted trigger would). Returns the new id, or null when it was already there. */
  const addItemRow = (row: Record<string, unknown>) => {
    const changes = insertRow('user_items', { ...row, user_id: userId }, true)
    if (changes === 0) return null
    const created = decode(
      'user_items',
      get('SELECT * FROM user_items WHERE user_id = ? AND title_id = ?', userId, row.title_id as string)!,
    )
    logHistory(null, created)
    return created.id as string
  }
  const patchItem = (id: string, patch: Record<string, unknown>) => {
    needItem(id)
    const before = itemRow(id)!
    updateRows('user_items', patch, 'id = ? AND user_id = ?', [id, userId], ITEM_LOCKED)
    const after = itemRow(id)!
    if ('progress' in patch || 'verdict' in patch || 'favourite' in patch) logHistory(before, after)
  }

  const notifications: SqliteData['notifications'] = {
    async latest({ onlyUncleared, limit }) {
      const rows = all(
        `SELECT ${columns('notifications', NOTIFICATION_COLUMNS)} FROM notifications WHERE user_id = ? ${onlyUncleared ? 'AND cleared_at IS NULL' : ''} ORDER BY created_at DESC LIMIT ?`,
        userId,
        limit,
      )
      return decodeAll('notifications', rows) as never
    },
    async markRead(ids) {
      if (ids && ids.length === 0) return
      run(
        `UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL ${ids ? `AND id IN (${marks(ids.length)})` : ''}`,
        nowIso(),
        userId,
        ...(ids ?? []),
      )
    },
    async setCleared(ids, cleared) {
      for (const part of chunks(ids))
        run(
          `UPDATE notifications SET cleared_at = ? WHERE user_id = ? AND id IN (${marks(part.length)})`,
          cleared ? nowIso() : null,
          userId,
          ...part,
        )
    },
    async cleared({ fadedBefore, limit }) {
      const rows = all(
        `SELECT ${columns('notifications', NOTIFICATION_COLUMNS)} FROM notifications WHERE user_id = ? AND (cleared_at IS NOT NULL OR read_at < ?) ORDER BY created_at DESC LIMIT ?`,
        userId,
        fadedBefore,
        limit,
      )
      return decodeAll('notifications', rows) as never
    },
    async restore(id, { markRead }) {
      run(
        `UPDATE notifications SET cleared_at = NULL ${markRead ? ', read_at = ?' : ''} WHERE id = ? AND user_id = ?`,
        ...(markRead ? [nowIso()] : []),
        id,
        userId,
      )
    },
  }

  const profile: SqliteData['profile'] = {
    async read(id, cols) {
      own(id)
      const row = get(`SELECT ${columns('profiles', split(cols))} FROM profiles WHERE user_id = ?`, userId)
      return row ? decode('profiles', row) : null
    },
    async update(id, patch) {
      own(id)
      // Only the server changes a role; the "new password needed" flag can be raised but not cleared or rewritten.
      if ('role' in patch) throw new Forbidden('role_change_not_allowed')
      const current = get<{ must_change_password: number; password_problem: string | null }>(
        'SELECT must_change_password, password_problem FROM profiles WHERE user_id = ?',
        userId,
      )
      if (
        current?.must_change_password &&
        (('must_change_password' in patch && !patch.must_change_password) ||
          ('password_problem' in patch && patch.password_problem !== current.password_problem))
      )
        throw new Forbidden('password_flag_locked')
      updateRows('profiles', patch, 'user_id = ?', [userId], new Set(['user_id', 'created_at', 'updated_at']))
    },
    async setTimezoneIfChanged(id, timezone) {
      own(id)
      run('UPDATE profiles SET timezone = ? WHERE user_id = ? AND (timezone IS NULL OR timezone <> ?)', timezone, userId, timezone)
    },
  }

  const shares: SqliteData['shares'] = {
    async active() {
      return decodeAll(
        'share_links',
        all(
          `SELECT ${columns('share_links', SHARE_COLUMNS)} FROM share_links WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC`,
          userId,
        ),
      ) as never
    },
    async create({ mediaType, collectionId, view }) {
      if (collectionId) needCollection(collectionId)
      const row = get(
        `INSERT INTO share_links (user_id, media_type, collection_id, view) VALUES (?, ?, ?, ?) RETURNING ${columns('share_links', SHARE_COLUMNS)}`,
        userId,
        mediaType,
        collectionId,
        view,
      )!
      return decode('share_links', row) as never
    },
    async setExpiry(id, expiresAt) {
      run('UPDATE share_links SET expires_at = ? WHERE id = ? AND user_id = ?', expiresAt, id, userId)
    },
    async revoke(id) {
      run('UPDATE share_links SET revoked_at = ? WHERE id = ? AND user_id = ?', nowIso(), id, userId)
    },
  }

  const itemsOfCollections = (ids: string[]) => {
    const byCollection = new Map<string, { user_item_id: string; position: number; added_at: string }[]>()
    for (const part of chunks(ids)) {
      for (const r of all<{ collection_id: string; user_item_id: string; position: number; added_at: string }>(
        `SELECT collection_id, user_item_id, position, added_at FROM collection_items WHERE collection_id IN (${marks(part.length)})`,
        ...part,
      )) {
        if (!byCollection.has(r.collection_id)) byCollection.set(r.collection_id, [])
        byCollection.get(r.collection_id)!.push({ user_item_id: r.user_item_id, position: r.position, added_at: r.added_at })
      }
    }
    return byCollection
  }
  const collections: SqliteData['collections'] = {
    async list() {
      const rows = all<RawRow>(
        'SELECT id, name, description, rules, created_at FROM collections WHERE user_id = ? ORDER BY created_at ASC',
        userId,
      )
      const items = itemsOfCollections(rows.map((r) => r.id as string))
      return rows.map((r) => ({ ...r, collection_items: items.get(r.id as string) ?? [] })) as never
    },
    async create({ name, description, rules }) {
      return get<{ id: string }>(
        'INSERT INTO collections (user_id, name, description, rules) VALUES (?, ?, ?, ?) RETURNING id',
        userId,
        name,
        description,
        rules,
      )!
    },
    async update(id, patch) {
      for (const k of Object.keys(patch)) if (!COLLECTION_WRITABLE.has(k)) throw new Forbidden(`column_not_writable:${k}`)
      updateRows('collections', patch, 'id = ? AND user_id = ?', [id, userId])
    },
    async exportRows() {
      const rows = all<RawRow>(
        'SELECT id, name, description, rules, created_at FROM collections WHERE user_id = ? ORDER BY created_at',
        userId,
      )
      const items = itemsOfCollections(rows.map((r) => r.id as string))
      return rows.map(({ id, ...r }) => ({ ...r, collection_items: items.get(id as string) ?? [] }))
    },
    async listForMerge() {
      const rows = all<RawRow>('SELECT id, name, rules FROM collections WHERE user_id = ?', userId)
      const items = itemsOfCollections(rows.map((r) => r.id as string))
      return rows.map((r) => ({ ...r, collection_items: (items.get(r.id as string) ?? []).map((i) => ({ user_item_id: i.user_item_id })) }))
    },
    async addItems(collectionId, itemIds, startPosition) {
      needCollection(collectionId)
      tx(() =>
        itemIds.forEach(
          (id, i) => (
            needItem(id),
            run(
              'INSERT INTO collection_items (collection_id, user_item_id, position) VALUES (?, ?, ?)',
              collectionId,
              id,
              startPosition + i,
            )
          ),
        ),
      )
    },
    async remove(id) {
      run('DELETE FROM collections WHERE id = ? AND user_id = ?', id, userId)
    },
    async addItem(collectionId, itemId, position) {
      needCollection(collectionId)
      needItem(itemId)
      run('INSERT OR IGNORE INTO collection_items (collection_id, user_item_id, position) VALUES (?, ?, ?)', collectionId, itemId, position)
    },
    async removeItem(collectionId, itemId) {
      needCollection(collectionId)
      run('DELETE FROM collection_items WHERE collection_id = ? AND user_item_id = ?', collectionId, itemId)
    },
    async setPosition(collectionId, itemId, position) {
      needCollection(collectionId)
      run('UPDATE collection_items SET position = ? WHERE collection_id = ? AND user_item_id = ?', position, collectionId, itemId)
    },
    async replaceItems(collectionId, itemIds) {
      needCollection(collectionId)
      tx(() => {
        run('DELETE FROM collection_items WHERE collection_id = ?', collectionId)
        itemIds.forEach(
          (id, i) => (
            needItem(id),
            run('INSERT INTO collection_items (collection_id, user_item_id, position) VALUES (?, ?, ?)', collectionId, id, i)
          ),
        )
      })
    },
  }

  const historyRow = (row: Record<string, unknown>) => {
    const out: Record<string, unknown> = { ...row, user_id: userId }
    for (const k of Object.keys(out)) if (k !== 'user_id' && !HISTORY_WRITABLE.has(k)) throw new Forbidden(`column_not_writable:${k}`)
    needItem(out.item_id as string)
    return out
  }
  const history: SqliteData['history'] = {
    async list() {
      return decodeAll(
        'history_entries',
        all(`SELECT ${columns('history_entries', HISTORY_COLUMNS)} FROM history_entries WHERE user_id = ? ORDER BY at DESC`, userId),
      ) as never
    },
    async add(e) {
      needItem(e.itemId)
      insertRow('history_entries', {
        user_id: userId,
        item_id: e.itemId,
        kind: e.kind,
        at: e.at,
        verdict: e.verdict,
        favourite: e.favourite,
        note: e.note,
        source: 'manual',
      })
    },
    async update(id, patch) {
      updateRows('history_entries', patch, 'id = ? AND user_id = ?', [id, userId], new Set(['id', 'user_id', 'item_id', 'created_at']))
    },
    async remove(id) {
      run('DELETE FROM history_entries WHERE id = ? AND user_id = ?', id, userId)
    },
    async insertMany(rows) {
      return tx(() =>
        rows.map((r) => {
          const row = historyRow(r)
          const keys = Object.keys(row)
          return get<{ id: string }>(
            `INSERT INTO history_entries (${columns('history_entries', keys)}) VALUES (${marks(keys.length)}) RETURNING id`,
            ...keys.map((k) => encode('history_entries', k, row[k])),
          )!.id
        }),
      )
    },
    async removeAppEntries(itemId) {
      run("DELETE FROM history_entries WHERE item_id = ? AND user_id = ? AND source = 'app'", itemId, userId)
    },
    async removeMany(ids) {
      for (const part of chunks(ids))
        run(`DELETE FROM history_entries WHERE user_id = ? AND id IN (${marks(part.length)})`, userId, ...part)
    },
    async replaceForItem(itemId, rows) {
      needItem(itemId)
      tx(() => {
        run('DELETE FROM history_entries WHERE item_id = ? AND user_id = ?', itemId, userId)
        for (const r of rows) insertRow('history_entries', historyRow({ ...r, item_id: itemId }))
      })
    },
  }

  const push: SqliteData['push'] = {
    async list() {
      return decodeAll(
        'push_subscriptions',
        all('SELECT * FROM push_subscriptions WHERE user_id = ? ORDER BY created_at DESC', userId).map(
          ({ user_id: _u, p256dh: _p, auth: _a, ...r }) => r,
        ),
      ) as never
    },
    async add(id, sub) {
      own(id)
      try {
        run(
          'INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, device) VALUES (?, ?, ?, ?, ?)',
          userId,
          sub.endpoint,
          sub.p256dh,
          sub.auth,
          sub.device,
        )
        return true
      } catch (err) {
        if (err instanceof Error && /UNIQUE/.test(err.message)) return false
        throw err
      }
    },
    async removeByEndpoint(endpoint) {
      run('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?', endpoint, userId)
    },
    async removeById(id) {
      run('DELETE FROM push_subscriptions WHERE id = ? AND user_id = ?', id, userId)
    },
  }

  const items: SqliteData['items'] = {
    async listAll() {
      const cols = Object.keys(kinds.user_items).filter((c) => c !== 'user_id')
      const rows = decodeAll(
        'user_items',
        all(`SELECT ${columns('user_items', cols)} FROM user_items WHERE user_id = ? ORDER BY created_at DESC, id`, userId),
      )
      const titles = new Map<string, RawRow>()
      for (const part of chunks([...new Set(rows.map((r) => r.title_id as string))])) {
        for (const t of decodeAll(
          'titles',
          all(`SELECT ${columns('titles', TITLE_COLUMNS)} FROM titles WHERE id IN (${marks(part.length)})`, ...part),
        ))
          titles.set(t.id as string, t)
      }
      return rows.map((r) => ({ ...r, title: titles.get(r.title_id as string) ?? null }))
    },
    async availability() {
      return decodeAll(
        'user_availability',
        all(
          `SELECT ${columns('user_availability', AVAILABILITY_COLUMNS)} FROM user_availability WHERE user_id = ? ORDER BY title_id`,
          userId,
        ),
      )
    },
    async ensure(titleId) {
      addItemRow({ title_id: titleId })
    },
    async update(id, row) {
      tx(() => patchItem(id, row))
      return decode(
        'user_items',
        get('SELECT updated_at, last_activity_at, started_at, completed_at, stalled_at FROM user_items WHERE id = ?', id)!,
      )
    },
    async setArchived(ids, archivedAt) {
      for (const part of chunks(ids))
        run(`UPDATE user_items SET archived_at = ? WHERE user_id = ? AND id IN (${marks(part.length)})`, archivedAt, userId, ...part)
    },
    async remove(ids) {
      for (const part of chunks(ids)) run(`DELETE FROM user_items WHERE user_id = ? AND id IN (${marks(part.length)})`, userId, ...part)
    },
    async exportRows(itemColumns, historyColumns) {
      const icols = split(itemColumns)
      const hcols = split(historyColumns)
      const rows = decodeAll(
        'user_items',
        all(`SELECT "id", ${columns('user_items', icols)}, "title_id" FROM user_items WHERE user_id = ?`, userId),
      )
      return rows.map(({ title_id, ...r }) => ({
        ...r,
        title: decode('titles', get('SELECT media_type, source, source_id, title, year FROM titles WHERE id = ?', title_id as string)!),
        history: decodeAll(
          'history_entries',
          all(`SELECT ${columns('history_entries', hcols)} FROM history_entries WHERE item_id = ?`, r.id as string),
        ),
      }))
    },
    async titleRefs() {
      return all<RawRow>(
        'SELECT i.id AS id, t.media_type, t.source, t.source_id FROM user_items i JOIN titles t ON t.id = i.title_id WHERE i.user_id = ?',
        userId,
      ).map((r) => ({
        id: r.id,
        title: { media_type: r.media_type, source: r.source, source_id: r.source_id },
      }))
    },
    async addTracked(row) {
      if (row.user_id !== undefined) own(row.user_id as string)
      return tx(() => addItemRow(row))
    },
    async patch(id, row) {
      tx(() => patchItem(id, row))
    },
    async insertMany(rows) {
      return tx(() => rows.filter((r) => addItemRow(r) !== null).length)
    },
    async addImported(id, titleId, start) {
      own(id)
      tx(() =>
        addItemRow({
          title_id: titleId,
          progress: start.progress,
          owned: start.owned,
          started_at: start.startedAt,
          completed_at: start.completedAt,
        }),
      )
    },
    async removeByTitle(id, titleId) {
      own(id)
      run('DELETE FROM user_items WHERE title_id = ? AND user_id = ?', titleId, userId)
    },
  }

  const importSkips: SqliteData['importSkips'] = {
    async list() {
      return all<{ key: string }>('SELECT key FROM import_skips WHERE user_id = ?', userId).map((r) => r.key)
    },
    async skip(id, keys) {
      own(id)
      tx(() => keys.forEach((k) => run('INSERT OR IGNORE INTO import_skips (user_id, key) VALUES (?, ?)', userId, k)))
    },
    async unskip(keys) {
      for (const part of chunks(keys)) run(`DELETE FROM import_skips WHERE user_id = ? AND key IN (${marks(part.length)})`, userId, ...part)
    },
  }

  const titles: SqliteData['titles'] = {
    async findIds(mediaType, source, sourceIds) {
      const out: { id: string; source_id: string }[] = []
      for (const part of chunks(sourceIds))
        out.push(
          ...all<{ id: string; source_id: string }>(
            `SELECT id, source_id FROM titles WHERE media_type = ? AND source = ? AND source_id IN (${marks(part.length)})`,
            mediaType,
            source,
            ...part,
          ),
        )
      return out
    },
  }

  const status: SqliteData['status'] = {
    async lastJobRun(job) {
      const row = get('SELECT job, ran_at, ok, summary FROM job_runs WHERE job = ? ORDER BY ran_at DESC LIMIT 1', job)
      return row ? decode('job_runs', row) : null
    },
    async newest(table, column) {
      if (!(table === 'user_availability' || table === 'user_items') || !(column === 'checked_at' || column === 'plex_checked_at'))
        throw new Error('unknown_column')
      const row = get<Record<string, string | null>>(
        `SELECT ${column} AS v FROM ${table} WHERE user_id = ? AND ${column} IS NOT NULL ORDER BY ${column} DESC LIMIT 1`,
        userId,
      )
      return row?.v ?? null
    },
  }

  const calendarFeed: SqliteData['calendarFeed'] = {
    async token() {
      return get<{ token: string }>('SELECT token FROM calendar_feeds WHERE user_id = ?', userId)?.token ?? null
    },
    async create(id, { replace }) {
      own(id)
      return tx(() => {
        if (replace) run('DELETE FROM calendar_feeds WHERE user_id = ?', userId)
        return get<{ token: string }>('INSERT INTO calendar_feeds (user_id) VALUES (?) RETURNING token', userId)!.token
      })
    },
  }

  const prices: SqliteData['prices'] = {
    async forCountry(code) {
      return decodeAll('game_prices', all('SELECT * FROM game_prices WHERE country_code = ? ORDER BY title_id', code.toUpperCase()))
    },
    async forTitle(titleId, code) {
      const row = get('SELECT * FROM game_prices WHERE title_id = ? AND country_code = ?', titleId, code.toUpperCase())
      return row ? decode('game_prices', row) : null
    },
  }

  return {
    notifications,
    profile,
    shares,
    collections,
    history,
    push,
    items,
    prices,
    importSkips,
    titles,
    status,
    calendarFeed,
    publicShare: createPublicShare(db),
  }
}

/** What anyone with a share link can read, no sign-in: the hosted `get_share_info` and `get_shared_list`. */
export function createPublicShare(db: DatabaseSync): SqliteData['publicShare'] {
  const kinds = schemaOf(db)
  const PRIORITY_IN_VIEW = /(^|&)(priority=|sort=priority(&|$)|group=priority(&|$))/
  return {
    async info(token) {
      const s = db
        .prepare(
          'SELECT s.media_type, c.name AS collection_name, c.description AS collection_description, s.created_at, s.view, s.expires_at FROM share_links s LEFT JOIN collections c ON c.id = s.collection_id WHERE s.token = ? AND s.revoked_at IS NULL',
        )
        .get(token) as RawRow | undefined
      if (!s) return []
      const expired = s.expires_at !== null && (s.expires_at as string) <= new Date().toISOString()
      return [
        {
          media_type: expired ? null : s.media_type,
          collection_name: expired ? null : s.collection_name,
          collection_description: expired ? null : s.collection_description,
          created_at: s.created_at,
          view: expired ? null : s.view,
          expired,
        },
      ]
    },
    async rows(token) {
      const link = db
        .prepare('SELECT user_id, media_type, collection_id, view, expires_at FROM share_links WHERE token = ? AND revoked_at IS NULL')
        .get(token) as RawRow | undefined
      if (!link || (link.expires_at !== null && (link.expires_at as string) <= new Date().toISOString())) return []
      const rows = db
        .prepare(
          `SELECT t.media_type, t.title, t.year, t.cover_url, t.genres, t.ratings, i.progress, i.verdict, i.favourite, i.owned, t.release_date,
                  coalesce(json_extract(t.metadata, '$.authors[0]'), json_extract(t.metadata, '$.developer[0]')) AS byline,
                  coalesce(ci.position, 0) AS sort_key, substr(i.created_at, 1, 10) AS added_at, i.priority, t.metadata
             FROM user_items i
             JOIN titles t ON t.id = i.title_id
             LEFT JOIN collection_items ci ON ci.collection_id = ? AND ci.user_item_id = i.id
            WHERE i.user_id = ? AND i.progress <> 'dropped' AND i.archived_at IS NULL
              AND (? IS NULL OR t.media_type = ?)
              AND (? IS NULL OR ci.user_item_id IS NOT NULL)
            ORDER BY coalesce(ci.position, 0), ci.added_at, i.updated_at DESC LIMIT 5000`,
        )
        .all(
          link.collection_id as string | null,
          link.user_id as string,
          link.media_type as string | null,
          link.media_type as string | null,
          link.collection_id as string | null,
        ) as RawRow[]
      const showPriority = PRIORITY_IN_VIEW.test((link.view as string | null) ?? '')
      return rows.map((r) => {
        const { metadata, ...rest } = decodeRow({ ...kinds.titles, ...kinds.user_items }, r) as RawRow & {
          metadata: Record<string, unknown> | null
        }
        const details = Object.fromEntries(
          Object.entries({
            status: metadata?.status,
            release_precision: metadata?.release_precision,
            release_label: metadata?.release_label,
          }).filter(([, v]) => v !== null && v !== undefined),
        )
        return { ...rest, priority: showPriority ? rest.priority : null, details }
      })
    },
  }
}
