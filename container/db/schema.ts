// What kind of value each column holds, read from the schema itself (the declared types in migrations/*.sql), so
// the SQLite driver of Stage 2c can turn rows into the shapes the app expects without a hand-kept list that could
// drift: BOOL_INT 0/1 becomes true/false, JSON_TEXT becomes a parsed value.
import type { DatabaseSync } from 'node:sqlite'

export type ColumnKind = 'bool' | 'json' | 'int' | 'real' | 'text'
export type SchemaMap = Record<string, Record<string, ColumnKind>>

const kindOf = (declared: string): ColumnKind => {
  const t = declared.toUpperCase()
  if (t === 'BOOL_INT') return 'bool'
  if (t === 'JSON_TEXT') return 'json'
  if (t.includes('INT')) return 'int'
  if (t === 'REAL') return 'real'
  return 'text'
}

export function describeSchema(db: DatabaseSync): SchemaMap {
  const out: SchemaMap = {}
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]
  for (const { name } of tables) {
    const cols = db.prepare(`PRAGMA table_info("${name}")`).all() as { name: string; type: string }[]
    out[name] = Object.fromEntries(cols.map((c) => [c.name, kindOf(c.type)]))
  }
  return out
}

/** A database row as the app sees it: booleans as true / false, JSON columns parsed. Unknown columns pass through. */
export function decodeRow(kinds: Record<string, ColumnKind>, row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) {
    const kind = kinds[k]
    out[k] =
      v === null || v === undefined
        ? null
        : kind === 'bool'
          ? v === 1 || v === true
          : kind === 'json' && typeof v === 'string'
            ? JSON.parse(v)
            : v
  }
  return out
}

/** The reverse, for writing: true / false to 1 / 0, objects and arrays to JSON text. */
export function encodeValue(kind: ColumnKind | undefined, v: unknown): unknown {
  if (v === undefined || v === null) return null
  if (kind === 'bool') return v ? 1 : 0
  if (kind === 'json') return JSON.stringify(v)
  return v
}
