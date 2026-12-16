// Recovering a self-hosted install from the server's own shell, for when nobody can sign in (the owner forgot the
// password and there's no other admin to make a reset link). Whoever can run commands in the container has the data
// folder anyway, so this asks for nothing more.
//
//   docker exec on-deck ondeck users                       who has an account
//   docker exec on-deck ondeck reset you@example.com       a one-hour, single-use link to choose a new password
//   docker exec on-deck ondeck enable you@example.com      turn a disabled account back on
//
// It works on the database the running server uses (SQLite takes turns between the two), so the server can stay up.
import type { DatabaseSync } from 'node:sqlite'
import { createAuth } from './auth.ts'
import { openDatabase } from './db/migrate.ts'

const USAGE = `On Deck server tools

  ondeck users                    list the accounts
  ondeck reset <email> [--url <address>]
                                  make a one-hour link to choose a new password (that signs the account out on its
                                  other devices). --url is the address you open On Deck at, e.g. https://deck.example.com
  ondeck enable <email>           turn a disabled account back on (a disabled account can't use a reset link)`

interface Options {
  /** Where lines go (the console, or a test's list). */
  log: (line: string) => void
  /** The address the app is opened at, when the caller doesn't say: the APP_URL setting, else a local default. */
  appUrl?: string
}

/** Runs one command. Returns the exit code: 0 done, 1 something to fix, 2 not understood. */
export async function runCli(args: string[], db: DatabaseSync, { log, appUrl }: Options): Promise<number> {
  const [command, ...rest] = args
  const flag = (name: string) => {
    const i = rest.indexOf(name)
    return i >= 0 ? rest[i + 1] : undefined
  }
  const email = rest
    .find((a, i) => !a.startsWith('--') && rest[i - 1] !== '--url')
    ?.trim()
    .toLowerCase()
  const find = (): { id: string; email: string } | null =>
    email
      ? ((db.prepare('SELECT id, email FROM users WHERE email = ?').get(email) as { id: string; email: string } | undefined) ?? null)
      : null

  if (command === 'users') {
    const rows = db
      .prepare(
        `SELECT u.email, u.disabled_at, u.last_sign_in_at, p.role
           FROM users u LEFT JOIN profiles p ON p.user_id = u.id ORDER BY u.created_at`,
      )
      .all() as { email: string; disabled_at: string | null; last_sign_in_at: string | null; role: string | null }[]
    if (rows.length === 0) log('No accounts yet. Open On Deck in a browser to create the owner account.')
    for (const r of rows) {
      log(
        `${r.email}  ${r.role ?? 'member'}${r.disabled_at ? '  DISABLED' : ''}  last signed in: ${r.last_sign_in_at ? r.last_sign_in_at.slice(0, 10) : 'never'}`,
      )
    }
    return 0
  }

  if (command === 'reset' || command === 'enable') {
    if (!email) {
      log(USAGE)
      return 2
    }
    const user = find()
    if (!user) {
      log(`There's no account for ${email}. Run "ondeck users" to see the accounts.`)
      return 1
    }
    const auth = createAuth(db)
    if (command === 'enable') {
      auth.setDisabled(user.id, false)
      log(`${user.email} is turned on again.`)
      return 0
    }
    const token = await auth.makeResetToken(user.id)
    const base = new URL('/reset-password', flag('--url') ?? appUrl ?? 'http://localhost:8080')
    base.searchParams.set('token_hash', token)
    base.searchParams.set('type', 'recovery')
    log(`Open this link within the hour, once, to choose a new password for ${user.email}:`)
    log('')
    log(base.toString())
    if (!flag('--url') && !appUrl) log('\nReplace localhost:8080 with the address you open On Deck at, or run this again with --url.')
    return 0
  }

  log(USAGE)
  return command ? 2 : 0
}

if (import.meta.main) {
  const dataDir = Deno.env.get('DATA_DIR') ?? 'data'
  const path = `${dataDir}/ondeck.sqlite`
  try {
    Deno.statSync(path)
  } catch {
    console.error(`No database at ${path}. Start On Deck once first, or set DATA_DIR to its data folder.`)
    Deno.exit(1)
  }
  const appUrl = Deno.env.get('APP_URL')
  Deno.exit(await runCli(Deno.args, openDatabase(path), { log: (l) => console.log(l), appUrl: appUrl && new URL(appUrl).origin }))
}
