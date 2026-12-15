// The self-host database: opening it, and bringing it up to date (Stage 2b of docs/SELFHOST-PLAN.md).
//
// Migrations are numbered SQL files (migrations/0001_baseline.sql, 0002_…), applied in order, each in its own
// transaction. When something is pending and the database already holds data, a copy is taken first (SQLite's
// online backup, a consistent snapshot even in WAL mode) and the newest few are kept. If a migration fails it is rolled back, the
// backup is kept, and an error is thrown, so the server never runs on a half-migrated database.
import { backup as copyDatabase, DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

export const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations/', import.meta.url))

/** Opens (creating if needed) the database file with the settings the app relies on. */
export function openDatabase(path: string): DatabaseSync {
  const db = new DatabaseSync(path)
  // Off by default in SQLite, and without it every ON DELETE CASCADE silently does nothing.
  db.exec('PRAGMA foreign_keys = ON')
  // Readers don't block the writer. WAL needs a local disk: not an SMB / NFS share.
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA busy_timeout = 5000')
  db.exec('PRAGMA synchronous = NORMAL')
  return db
}

export class MigrationError extends Error {
  constructor(
    readonly version: string,
    readonly backup: string | null,
    cause: unknown,
  ) {
    super(`Migration ${version} failed and was rolled back: ${cause instanceof Error ? cause.message : String(cause)}`, { cause })
    this.name = 'MigrationError'
  }
}

export interface MigrateOptions {
  /** Folder of `NNNN_name.sql` files. Defaults to the ones shipped with the server. */
  dir?: string
  /** Where backups go (created if needed). Required unless the database is in memory or empty. */
  backupDir?: string
  /** How many backups to keep. */
  keep?: number
  log?: (message: string) => void
}

export interface MigrateResult {
  applied: string[]
  /** The backup taken before applying, when there was data to protect. */
  backup: string | null
}

const FILE = /^(\d{4})_[a-z0-9_]+\.sql$/

function listMigrations(dir: string): { version: string; path: string }[] {
  const files: { version: string; path: string }[] = []
  for (const entry of Deno.readDirSync(dir)) {
    if (!entry.isFile) continue
    const m = FILE.exec(entry.name)
    if (!m) throw new Error(`Unexpected file in migrations: ${entry.name}`)
    files.push({ version: entry.name.replace(/\.sql$/, ''), path: dir + (dir.endsWith('/') ? '' : '/') + entry.name })
  }
  files.sort((a, b) => a.version.localeCompare(b.version))
  const seen = new Set<string>()
  for (const f of files) {
    const n = f.version.slice(0, 4)
    if (seen.has(n)) throw new Error(`Two migrations share the number ${n}`)
    seen.add(n)
  }
  return files
}

const hasData = (db: DatabaseSync) =>
  (db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").get() as { n: number }).n > 0

export async function migrate(db: DatabaseSync, opts: MigrateOptions = {}): Promise<MigrateResult> {
  const log = opts.log ?? (() => undefined)
  const all = listMigrations(opts.dir ?? MIGRATIONS_DIR)
  const dataBefore = hasData(db)
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)')
  const done = new Set((db.prepare('SELECT version FROM schema_migrations').all() as { version: string }[]).map((r) => r.version))
  const known = new Set(all.map((m) => m.version))
  for (const v of done)
    if (!known.has(v))
      throw new Error(
        `This database has migration ${v}, which this version of On Deck doesn't know. It was made by a newer version; update On Deck instead of downgrading.`,
      )
  const pending = all.filter((m) => !done.has(m.version))
  if (pending.length === 0) return { applied: [], backup: null }

  let backup: string | null = null
  // Something to protect: a database that had tables before this run (an upgrade), not a brand-new file.
  if (dataBefore && opts.backupDir && (db.prepare('PRAGMA database_list').all() as { file: string }[])[0]?.file) {
    Deno.mkdirSync(opts.backupDir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    backup = `${opts.backupDir}/ondeck-${stamp}-before-${pending[0].version}.sqlite`
    await copyDatabase(db, backup)
    log(`Backed up the database to ${backup}`)
    pruneBackups(opts.backupDir, opts.keep ?? 5)
  }

  const applied: string[] = []
  for (const m of pending) {
    const sql = Deno.readTextFileSync(m.path)
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(sql)
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(m.version, new Date().toISOString())
      db.exec('COMMIT')
    } catch (err) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // already rolled back by SQLite
      }
      throw new MigrationError(m.version, backup, err)
    }
    applied.push(m.version)
    log(`Applied ${m.version}`)
  }
  return { applied, backup }
}

function pruneBackups(dir: string, keep: number) {
  const names = [...Deno.readDirSync(dir)]
    .filter((e) => e.isFile && /^ondeck-.*\.sqlite$/.test(e.name))
    .map((e) => e.name)
    .sort()
  for (const old of names.slice(0, Math.max(0, names.length - keep))) Deno.removeSync(`${dir}/${old}`)
}
