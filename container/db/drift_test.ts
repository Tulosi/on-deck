// Drift guard (the mirror rule): every column the hosted driver and the app's field lists name must exist in the
// SQLite schema, so a column added for the hosted app can't be forgotten for self-host. This reads the source as
// text (the app code needs a browser build to import) and compares against the migrated SQLite schema.
import { assert } from 'jsr:@std/assert@1'
import { migrate, openDatabase } from './migrate.ts'
import { describeSchema } from './schema.ts'

const read = (rel: string) => Deno.readTextFileSync(new URL(`../../${rel}`, import.meta.url))
const words = (list: string) =>
  list
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean)

/** The string items of `const NAME = [ ... ]`. */
const arrayOf = (src: string, name: string) => {
  const m = new RegExp(`const ${name}\\s*=\\s*\\[([^\\]]*)\\]`).exec(src)
  assert(m, `couldn't find ${name}`)
  return [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1])
}
/** The string value of `const NAME =\n 'a, b, c'` (also a template with ${…} parts removed). */
const stringOf = (src: string, name: string) => {
  const m = new RegExp(`const ${name}\\s*=\\s*([\`'])([^\`']*)\\1`).exec(src)
  assert(m, `couldn't find ${name}`)
  return m[2]
}

Deno.test('every column the app names exists in the SQLite schema', async () => {
  const db = openDatabase(':memory:')
  await migrate(db)
  const schema = describeSchema(db)
  const missing: string[] = []
  const check = (table: string, cols: string[]) => {
    assert(cols.length > 0, `found no columns to check for ${table} (did a source line change shape?)`)
    for (const c of cols) if (!(c in (schema[table] ?? {}))) missing.push(`${table}.${c}`)
  }

  const driver = read('src/lib/data/supabaseDriver.ts')
  check('notifications', words(stringOf(driver, 'NOTIFICATION_COLUMNS')))
  check('share_links', words(stringOf(driver, 'SHARE_COLUMNS')))
  check('titles', words(stringOf(driver, 'TITLE_COLUMNS')))
  // ITEM_COLUMNS is `id, owned, …, title:titles(${TITLE_COLUMNS})`: the part before the join.
  check('user_items', words(stringOf(driver, 'ITEM_COLUMNS').replace(/,\s*title:titles\(.*$/, '')))

  const backup = read('src/lib/backup.ts')
  check('user_items', arrayOf(backup, 'ITEM_FIELDS'))
  check('history_entries', arrayOf(backup, 'HISTORY_FIELDS'))
  check('profiles', arrayOf(backup, 'SETTINGS_FIELDS'))

  // The profile columns the settings page reads.
  const integ = read('src/lib/integrations.ts')
  const profile = /profile\.read\(\s*user!\.id,\s*'([^']+)'/.exec(integ)
  assert(profile, "couldn't find the profile read")
  check('profiles', words(profile[1]))

  // Hand-written column names in the driver's other selects and writes.
  check('user_availability', words(/from\('user_availability'\)\s*\.select\(\s*'([^']+)'/.exec(driver)?.[1] ?? ''))
  check('history_entries', words(/from\('history_entries'\)\s*\.select\(\s*'([^']+)'/.exec(driver)?.[1] ?? ''))
  check('user_items', words(/\.select\(\s*'(updated_at, last_activity_at[^']+)'/.exec(driver)?.[1] ?? ''))
  check('job_runs', words(/from\('job_runs'\)\s*\.select\(\s*'([^']+)'/.exec(driver)?.[1] ?? ''))

  assert(missing.length === 0, `Columns missing from container/db/migrations: ${missing.join(', ')}`)
})
