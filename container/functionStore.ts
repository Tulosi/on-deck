// The self-host implementation of the Edge Functions' store (supabase/functions/_shared/store.ts) over SQLite.
// Installed at start with setStore(). Each operation does what the hosted one does (storeSupabase.ts); the
// contract tests in functionStore_contract_test.ts run the same expectations against this one.
//
// Not here yet (Stage 2d, with sign-in and sessions): making accounts with a password, reset links, and turning an
// account off. They throw `accounts_not_ready` until then.
import type { DatabaseSync } from 'node:sqlite'
import { decrypt, encrypt } from '../supabase/functions/_shared/admin/crypto.ts'
import type { InviteRow, SealedInvite, ServerStore, SyncColumn } from '../supabase/functions/_shared/store.ts'
import { decodeRow, describeSchema, encodeValue, type SchemaMap } from './db/schema.ts'
import { createSqliteData } from './data/sqlite.ts'
import type { Auth } from './auth.ts'

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>
type Param = string | number | null

const SYNC_COLUMNS: SyncColumn[] = ['plex_synced_at', 'jellyfin_synced_at', 'steam_synced_at', 'gog_synced_at']
const marks = (n: number) => Array.from({ length: n }, () => '?').join(', ')
const chunks = <T>(xs: T[], size = 500) => Array.from({ length: Math.ceil(xs.length / size) }, (_, i) => xs.slice(i * size, (i + 1) * size))

export function createSqliteStore(db: DatabaseSync, auth: Auth): ServerStore {
  const kinds: SchemaMap = describeSchema(db)
  const run = (sql: string, ...p: Param[]) => db.prepare(sql).run(...p)
  const all = (sql: string, ...p: Param[]) => db.prepare(sql).all(...p) as Row[]
  const get = (sql: string, ...p: Param[]) => (db.prepare(sql).get(...p) as Row | undefined) ?? null
  const decode = (table: string, row: Row) => decodeRow(kinds[table], row)
  const decodeAll = (table: string, rows: Row[]) => rows.map((r) => decode(table, r))
  /** The names are real columns of the table (a column list from a function can't carry SQL). */
  const cols = (table: string, names: string[]) => {
    for (const c of names) if (!(c in kinds[table])) throw new Error(`unknown_column:${table}.${c}`)
    return names.map((c) => `"${c}"`).join(', ')
  }
  const split = (list: string) =>
    list
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean)
  const enc = (table: string, col: string, v: unknown) => encodeValue(kinds[table][col], v) as Param
  const setClause = (table: string, patch: Row) => {
    const keys = Object.keys(patch).filter((k) => patch[k] !== undefined)
    return {
      keys,
      sql: cols(table, keys)
        .split(', ')
        .map((c) => `${c} = ?`)
        .join(', '),
      values: keys.map((k) => enc(table, k, patch[k])),
    }
  }
  const update = (table: string, patch: Row, where: string, ...params: Param[]) => {
    const s = setClause(table, patch)
    if (!s.keys.length) return 0
    return Number(run(`UPDATE ${table} SET ${s.sql} WHERE ${where}`, ...s.values, ...params).changes)
  }
  const inList = <T extends Param>(ids: T[], fn: (part: T[], list: string) => Row[]) =>
    chunks(ids).flatMap((part) => fn(part, marks(part.length)))
  /** A library entry's title, joined in the way PostgREST nests it. */
  const titleOf = (titleId: string, names: string[]) => {
    const t = get(`SELECT ${cols('titles', names)} FROM titles WHERE id = ?`, titleId)
    return t ? decode('titles', t) : null
  }
  const withTitle = (rows: Row[], names: string[], keep: string[]) =>
    decodeAll('user_items', rows).map((r) => ({
      ...Object.fromEntries(keep.map((k) => [k, r[k]])),
      title: titleOf(r.title_id as string, names),
    }))

  return {
    titles: {
      async forDaily(ids) {
        return decodeAll(
          'titles',
          inList(ids, (part, l) =>
            all(
              `SELECT ${cols('titles', ['id', 'media_type', 'source', 'source_id', 'title', 'release_date', 'metadata', 'refreshed_at', 'release_seen'])} FROM titles WHERE id IN (${l})`,
              ...part,
            ),
          ),
        )
      },
      async setReleaseSeen(id, seen) {
        update('titles', { release_seen: seen }, 'id = ?', id)
      },
      async setExternalIds(titleId, ids) {
        update('titles', { external_ids: ids }, 'id = ?', titleId)
      },
      async forPricing(ids) {
        return decodeAll(
          'titles',
          inList(ids, (part, l) => all(`SELECT id, media_type, external_ids, metadata FROM titles WHERE id IN (${l})`, ...part)),
        )
      },
      async save(row) {
        const keys = Object.keys(row).filter((k) => row[k] !== undefined)
        const names = cols('titles', keys)
        const conflict = ['media_type', 'source', 'source_id']
        const sets = keys.filter((k) => !conflict.includes(k) && k !== 'id').map((k) => `"${k}" = excluded."${k}"`)
        const saved = get(
          `INSERT INTO titles (${names}) VALUES (${marks(keys.length)}) ON CONFLICT (media_type, source, source_id) DO ${
            sets.length ? `UPDATE SET ${sets.join(', ')}` : 'NOTHING'
          } RETURNING *`,
          ...keys.map((k) => enc('titles', k, row[k])),
        )
        return decode(
          'titles',
          saved ??
            get('SELECT * FROM titles WHERE media_type = ? AND source = ? AND source_id = ?', row.media_type, row.source, row.source_id)!,
        )
      },
      async ratingsOf(mediaType, source, sourceId) {
        const r = get('SELECT ratings FROM titles WHERE media_type = ? AND source = ? AND source_id = ?', mediaType, source, sourceId)
        return r ? (decode('titles', r).ratings as Row | null) : null
      },
      async gameBySteamAppId(appId) {
        const r = get(
          "SELECT * FROM titles WHERE media_type = 'game' AND source = 'igdb' AND CAST(json_extract(external_ids, '$.steam_appid') AS TEXT) = ? LIMIT 1",
          appId,
        )
        return r ? decode('titles', r) : null
      },
      async adoptAsIgdb(titleId, igdbId) {
        try {
          update('titles', { source: 'igdb', source_id: igdbId }, 'id = ?', titleId)
        } catch (err) {
          console.error(err)
        }
      },
      async idBySource(mediaType, source, sourceId) {
        return (
          (get('SELECT id FROM titles WHERE media_type = ? AND source = ? AND source_id = ?', mediaType, source, sourceId)?.id as
            string | undefined) ?? null
        )
      },
    },

    items: {
      async raiseLastActivity(userId, titleId, iso) {
        run(
          'UPDATE user_items SET last_activity_at = ? WHERE user_id = ? AND title_id = ? AND (last_activity_at IS NULL OR last_activity_at < ?)',
          iso,
          userId,
          titleId,
          iso,
        )
      },
      async syncRows(userId, store, titleIds) {
        const fields =
          store === 'steam'
            ? ['id', 'owned', 'owned_locked', 'progress', 'progress_locked', 'started_at', 'steam_playtime_minutes']
            : ['id', 'owned', 'owned_locked', 'progress', 'progress_locked', 'started_at', 'gog_playtime_minutes', 'gog_last_played']
        const titleCols =
          store === 'steam' ? ['id', 'media_type', 'external_ids'] : ['id', 'media_type', 'source', 'source_id', 'external_ids']
        const base = `SELECT ${cols('user_items', [...fields, 'title_id'])} FROM user_items WHERE user_id = ?`
        const rows = titleIds?.length
          ? inList(titleIds, (part, l) => all(`${base} AND title_id IN (${l})`, userId, ...part))
          : all(base, userId)
        return withTitle(rows, titleCols, fields)
      },
      async patch(userId, id, patch) {
        // Through the app driver, so a status change logs its history entry like it does on the hosted side.
        await createSqliteData(db, userId).items.patch(id, patch)
      },
      async titleRefs(userId) {
        return all('SELECT title_id FROM user_items WHERE user_id = ?', userId).map((r) => ({
          title: titleOf(r.title_id, ['id', 'media_type', 'source', 'source_id']),
        }))
      },
      async titleDetails(userId) {
        return all('SELECT title_id FROM user_items WHERE user_id = ?', userId).map((r) => ({
          title: titleOf(r.title_id, ['id', 'media_type', 'external_ids', 'metadata']),
        }))
      },
      async activeForDaily() {
        return decodeAll(
          'user_items',
          all("SELECT user_id, title_id, progress, owned, notify FROM user_items WHERE progress <> 'dropped' AND archived_at IS NULL"),
        )
      },
      async plexCandidates(userId) {
        const fields = [
          'id',
          'progress',
          'current_season',
          'current_episode',
          'season_overrides',
          'episode_overrides',
          'plex_sync',
          'watch_source',
          'plex_server',
        ]
        const rows = all(
          `SELECT ${cols('user_items', [...fields, 'title_id'])} FROM user_items
            WHERE user_id = ? AND plex_sync <> 0 AND archived_at IS NULL AND progress IN ('wanted', 'in_progress', 'caught_up')
            ORDER BY plex_checked_at ASC NULLS FIRST LIMIT 40`,
          userId,
        )
        return withTitle(rows, ['title', 'media_type', 'source', 'source_id', 'metadata'], fields)
      },
      async libraryTitles(userId) {
        return all('SELECT title_id FROM user_items WHERE user_id = ?', userId).map((r) => ({
          title: titleOf(r.title_id, ['media_type', 'source', 'source_id', 'external_ids']),
        }))
      },
      async forCalendar(userId) {
        return all('SELECT progress, title_id FROM user_items WHERE user_id = ? AND archived_at IS NULL', userId).map((r) => ({
          progress: r.progress as string,
          title: titleOf(r.title_id, ['id', 'title', 'media_type', 'release_date', 'metadata']),
        }))
      },
    },

    profiles: {
      async forDaily(userIds) {
        return decodeAll(
          'profiles',
          inList(userIds, (part, l) =>
            all(`SELECT user_id, timezone, country_code, daily_checked_at, alert_settings FROM profiles WHERE user_id IN (${l})`, ...part),
          ),
        )
      },
      async role(userId) {
        return (get('SELECT role FROM profiles WHERE user_id = ?', userId)?.role as string | undefined) ?? null
      },
      async listAll() {
        return decodeAll('profiles', all('SELECT user_id, display_name, role, must_change_password FROM profiles')) as never
      },
      async setRole(userId, role) {
        update('profiles', { role }, 'user_id = ?', userId)
      },
      async stampSynced(userId, column, nowIso, olderThanIso) {
        if (!SYNC_COLUMNS.includes(column)) throw new Error('unknown_column')
        run(`UPDATE profiles SET ${column} = ? WHERE user_id = ? AND (${column} IS NULL OR ${column} < ?)`, nowIso, userId, olderThanIso)
      },
      async update(userId, patch) {
        update('profiles', patch, 'user_id = ?', userId)
      },
      async read(userId, columns) {
        const r = get(`SELECT ${cols('profiles', split(columns))} FROM profiles WHERE user_id = ?`, userId)
        return r ? decode('profiles', r) : null
      },
    },

    integrations: {
      async read(userId, columns) {
        const r = get(`SELECT ${cols('user_integrations', columns)} FROM user_integrations WHERE user_id = ?`, userId)
        return r ? decode('user_integrations', r) : null
      },
      async secrets(userId) {
        const out: Record<string, string> = {}
        for (const r of all('SELECT name, ciphertext, iv FROM user_secrets WHERE user_id = ?', userId))
          out[r.name] = await decrypt(r.ciphertext, r.iv)
        return out
      },
      async setSecret(userId, name, value) {
        if (value === null) {
          run('DELETE FROM user_secrets WHERE user_id = ? AND name = ?', userId, name)
          return
        }
        const sealed = await encrypt(value)
        run(
          `INSERT INTO user_secrets (user_id, name, ciphertext, iv) VALUES (?, ?, ?, ?)
             ON CONFLICT (user_id, name) DO UPDATE SET ciphertext = excluded.ciphertext, iv = excluded.iv, saved_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
          userId,
          name,
          sealed.ciphertext,
          sealed.iv,
        )
      },
      async upsert(userId, fields) {
        const keys = Object.keys(fields).filter((k) => fields[k] !== undefined && k !== 'user_id')
        const sets = keys.map((k) => `"${k}" = excluded."${k}"`)
        run(
          `INSERT INTO user_integrations (${cols('user_integrations', ['user_id', ...keys])}) VALUES (${marks(keys.length + 1)})
             ON CONFLICT (user_id) DO ${sets.length ? `UPDATE SET ${sets.join(', ')}` : 'NOTHING'}`,
          userId,
          ...keys.map((k) => enc('user_integrations', k, fields[k])),
        )
      },
      async update(userId, fields) {
        update('user_integrations', fields, 'user_id = ?', userId)
      },
    },

    appSecrets: {
      async list() {
        return all('SELECT name, ciphertext, iv FROM app_secrets') as never
      },
    },

    settings: {
      async get(key) {
        const r = get('SELECT value FROM app_settings WHERE key = ?', key)
        return r ? decode('app_settings', r).value : null
      },
      async set(key, value, by) {
        run(
          `INSERT INTO app_settings (key, value, updated_by) VALUES (?, ?, ?)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
          key,
          JSON.stringify(value),
          by,
        )
      },
    },

    accounts: {
      async listPeople() {
        return all('SELECT id, email, created_at, last_sign_in_at, disabled_at FROM users ORDER BY created_at').map((u) => ({
          id: u.id as string,
          email: u.email as string,
          createdAt: u.created_at as string,
          lastSignInAt: (u.last_sign_in_at as string | null) ?? null,
          disabled: u.disabled_at !== null,
        }))
      },
      async person(id) {
        const u = get('SELECT id, email FROM users WHERE id = ?', id)
        return u ? { id: u.id as string, email: u.email as string } : null
      },
      // No email on a self-hosted server: the link goes to the person who asked for it (an admin), to pass on. It opens
      // the app's reset page with a one-hour, single-use code; /api/auth/recover turns the code into a sign-in.
      async resetLink(email, redirectTo) {
        const u = get('SELECT id FROM users WHERE email = ?', email.toLowerCase())
        if (!u) throw new Error('not_found')
        const token = await auth.makeResetToken(u.id as string)
        const base = new URL(redirectTo || Deno.env.get('APP_URL') || 'http://localhost:8080/reset-password')
        base.searchParams.set('token_hash', token)
        base.searchParams.set('type', 'recovery')
        return base.toString()
      },
      async setDisabled(id, disabled) {
        auth.setDisabled(id, disabled)
      },
      async create(a) {
        const id = await auth.createAccount({ email: a.email, password: a.password })
        if (a.name) run('UPDATE profiles SET display_name = ? WHERE user_id = ?', a.name, id)
        return id
      },
      async delete(id) {
        run('DELETE FROM users WHERE id = ?', id)
      },
      async transferOwnership(from, to) {
        db.exec('BEGIN IMMEDIATE')
        try {
          if (get('SELECT 1 FROM profiles WHERE user_id = ? AND role = ?', from, 'owner') === null) throw new Error('not_owner')
          if (get('SELECT 1 FROM profiles WHERE user_id = ? AND role = ?', to, 'admin') === null) throw new Error('not_an_admin')
          run("UPDATE profiles SET role = 'admin' WHERE user_id = ?", from)
          run("UPDATE profiles SET role = 'owner' WHERE user_id = ?", to)
          db.exec('COMMIT')
        } catch (err) {
          db.exec('ROLLBACK')
          throw err
        }
      },
      async titleCounts() {
        return all('SELECT user_id, count(*) AS titles FROM user_items GROUP BY user_id').map((r) => ({
          user_id: r.user_id as string,
          titles: Number(r.titles),
        }))
      },
      async setProfile(userId, p) {
        update(
          'profiles',
          { role: p.role, must_change_password: p.mustChangePassword, ...(p.displayName ? { display_name: p.displayName } : {}) },
          'user_id = ?',
          userId,
        )
      },
      async remove(userId) {
        run('DELETE FROM users WHERE id = ?', userId)
      },
      async displayName(userId) {
        return (get('SELECT display_name FROM profiles WHERE user_id = ?', userId)?.display_name as string | null | undefined) ?? null
      },
    },

    invites: {
      async byTokenHash(hash) {
        return (
          (get(
            'SELECT id, email, name, note, role, created_by, expires_at, used_at, cancelled_at FROM invites WHERE token_hash = ?',
            hash,
          ) as InviteRow | null) ?? null
        )
      },
      async claim(id, nowIso) {
        return (
          Number(
            run(
              'UPDATE invites SET used_at = ? WHERE id = ? AND used_at IS NULL AND cancelled_at IS NULL AND expires_at > ?',
              nowIso,
              id,
              nowIso,
            ).changes,
          ) > 0
        )
      },
      async setUsedBy(id, userId) {
        run('UPDATE invites SET used_by = ? WHERE id = ?', userId, id)
      },
      async release(id) {
        run('UPDATE invites SET used_at = NULL WHERE id = ?', id)
      },
      async listOpen() {
        return all(
          'SELECT id, email, name, note, role, created_by, created_at, expires_at, used_at, cancelled_at FROM invites WHERE used_at IS NULL AND cancelled_at IS NULL ORDER BY created_at DESC',
        ) as unknown as InviteRow[]
      },
      async create(row) {
        const keys = Object.keys(row)
        return get(
          `INSERT INTO invites (${cols('invites', keys)}) VALUES (${marks(keys.length)}) RETURNING id, expires_at`,
          ...keys.map((k) => enc('invites', k, row[k])),
        )! as { id: string; expires_at: string }
      },
      async sealed(id) {
        return (
          (get('SELECT token_cipher, token_iv, expires_at, used_at, cancelled_at FROM invites WHERE id = ?', id) as SealedInvite | null) ??
          null
        )
      },
      async cancel(id, nowIso) {
        run('UPDATE invites SET cancelled_at = ? WHERE id = ? AND used_at IS NULL', nowIso, id)
      },
    },

    services: {
      async savedKeys() {
        return all('SELECT name, last4, saved_at FROM app_secrets') as never
      },
      async saveKeys(rows) {
        for (const r of rows) {
          const keys = Object.keys(r)
          const sets = keys.filter((k) => k !== 'name').map((k) => `"${k}" = excluded."${k}"`)
          run(
            `INSERT INTO app_secrets (${cols('app_secrets', keys)}) VALUES (${marks(keys.length)}) ON CONFLICT (name) DO UPDATE SET ${sets.join(', ')}`,
            ...keys.map((k) => enc('app_secrets', k, r[k])),
          )
        }
      },
      async removeKeys(names) {
        for (const part of chunks(names)) run(`DELETE FROM app_secrets WHERE name IN (${marks(part.length)})`, ...part)
      },
      async statuses() {
        return all('SELECT service, state, message, checked_at, expires_at FROM app_service_status') as never
      },
      async saveStatus(row) {
        const keys = Object.keys(row)
        const sets = keys.filter((k) => k !== 'service').map((k) => `"${k}" = excluded."${k}"`)
        run(
          `INSERT INTO app_service_status (${cols('app_service_status', keys)}) VALUES (${marks(keys.length)}) ON CONFLICT (service) DO UPDATE SET ${sets.join(', ')}`,
          ...keys.map((k) => enc('app_service_status', k, row[k])),
        )
      },
      async removeStatus(service) {
        run('DELETE FROM app_service_status WHERE service = ?', service)
      },
    },

    availability: {
      async availableFor(userId, titleIds) {
        return decodeAll(
          'user_availability',
          inList(titleIds, (part, l) =>
            all(
              `SELECT ${cols('user_availability', ['title_id', 'plex_status', 'jellyfin_status', 'streaming', 'became_available_at', 'server_ready_at', 'server_ready_on', 'server_ready_requested'])}
                 FROM user_availability WHERE user_id = ? AND available = 1 AND title_id IN (${l})`,
              userId,
              ...part,
            ),
          ),
        )
      },
      async existing(userId) {
        return decodeAll(
          'user_availability',
          all('SELECT title_id, available, checked_at, plex_status, jellyfin_status FROM user_availability WHERE user_id = ?', userId),
        )
      },
      async upsert(rows) {
        db.exec('BEGIN IMMEDIATE')
        try {
          for (const r of rows) {
            const keys = Object.keys(r).filter((k) => r[k] !== undefined)
            const sets = keys.filter((k) => k !== 'user_id' && k !== 'title_id').map((k) => `"${k}" = excluded."${k}"`)
            run(
              `INSERT INTO user_availability (${cols('user_availability', keys)}) VALUES (${marks(keys.length)}) ON CONFLICT (user_id, title_id) DO ${sets.length ? `UPDATE SET ${sets.join(', ')}` : 'NOTHING'}`,
              ...keys.map((k) => enc('user_availability', k, r[k])),
            )
          }
          db.exec('COMMIT')
        } catch (err) {
          db.exec('ROLLBACK')
          throw err
        }
      },
    },

    prices: {
      async forTitles(country, titleIds) {
        return decodeAll(
          'game_prices',
          inList(titleIds, (part, l) => all(`SELECT * FROM game_prices WHERE country_code = ? AND title_id IN (${l})`, country, ...part)),
        )
      },
      async fetchedAt(country, titleIds) {
        return inList(titleIds, (part, l) =>
          all(`SELECT title_id, fetched_at FROM game_prices WHERE country_code = ? AND title_id IN (${l})`, country, ...part),
        )
      },
      async upsert(rows) {
        db.exec('BEGIN IMMEDIATE')
        try {
          for (const r of rows) {
            const keys = Object.keys(r).filter((k) => r[k] !== undefined)
            const sets = keys.filter((k) => k !== 'title_id' && k !== 'country_code').map((k) => `"${k}" = excluded."${k}"`)
            run(
              `INSERT INTO game_prices (${cols('game_prices', keys)}) VALUES (${marks(keys.length)}) ON CONFLICT (title_id, country_code) DO ${sets.length ? `UPDATE SET ${sets.join(', ')}` : 'NOTHING'}`,
              ...keys.map((k) => enc('game_prices', k, r[k])),
            )
          }
          db.exec('COMMIT')
        } catch (err) {
          db.exec('ROLLBACK')
          throw err
        }
      },
    },

    notifications: {
      async recentPriceAlerts(userId) {
        return decodeAll(
          'notifications',
          all(
            "SELECT title_id, kind, payload, created_at FROM notifications WHERE user_id = ? AND kind IN ('price_low', 'price_deal') ORDER BY created_at DESC LIMIT 500",
            userId,
          ),
        )
      },
      async addNew(alerts) {
        const added: Row[] = []
        db.exec('BEGIN IMMEDIATE')
        try {
          for (const a of alerts) {
            const keys = Object.keys(a).filter((k) => a[k] !== undefined)
            const r = get(
              `INSERT INTO notifications (${cols('notifications', keys)}) VALUES (${marks(keys.length)}) ON CONFLICT (user_id, dedup_key) DO NOTHING RETURNING id, title_id, kind, message, read_at`,
              ...keys.map((k) => enc('notifications', k, a[k])),
            )
            if (r) added.push(r)
          }
          db.exec('COMMIT')
        } catch (err) {
          db.exec('ROLLBACK')
          throw err
        }
        return added as never
      },
    },

    importSkips: {
      async keys(userId) {
        return all('SELECT key FROM import_skips WHERE user_id = ?', userId).map((r) => r.key as string)
      },
    },

    jobs: {
      async record(job, ok, summary) {
        run('INSERT INTO job_runs (job, ok, summary) VALUES (?, ?, ?)', job, ok ? 1 : 0, JSON.stringify(summary))
      },
    },

    calendarFeeds: {
      async userIdByToken(token) {
        return (get('SELECT user_id FROM calendar_feeds WHERE token = ?', token)?.user_id as string | undefined) ?? null
      },
    },

    pushSubscriptions: {
      async byEndpoint(userId, endpoint) {
        return (
          (get('SELECT id, ip, seen_at FROM push_subscriptions WHERE user_id = ? AND endpoint = ?', userId, endpoint) as {
            id: string
            ip: string | null
            seen_at: string | null
          } | null) ?? null
        )
      },
      async setSeen(id, patch) {
        update('push_subscriptions', patch, 'id = ?', id)
      },
      async count(userId) {
        return Number(get('SELECT count(*) AS n FROM push_subscriptions WHERE user_id = ?', userId)!.n)
      },
      async forUser(userId) {
        return all('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?', userId) as never
      },
      async remove(id) {
        run('DELETE FROM push_subscriptions WHERE id = ?', id)
      },
      async markPushed(id, iso) {
        run('UPDATE push_subscriptions SET last_push_at = ? WHERE id = ?', iso, id)
      },
    },
  }
}
