// The server-shell recovery tool (cli.ts): list accounts, make a reset link, turn a disabled account back on.
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1'
import { createAuth } from './auth.ts'
import { runCli } from './cli.ts'
import { migrate, openDatabase } from './db/migrate.ts'

async function setup() {
  const db = openDatabase(':memory:')
  await migrate(db)
  const auth = createAuth(db, { iterations: 1000 })
  await auth.createAccount({ email: 'owner@example.com', password: 'correct horse battery 7' })
  const lines: string[] = []
  const run = (...args: string[]) => runCli(args, db, { log: (l) => lines.push(l), appUrl: 'https://deck.example.com' })
  return { db, auth, lines, run }
}

Deno.test('cli: users lists the accounts, and says so when there are none', async () => {
  const { run, lines } = await setup()
  assertEquals(await run('users'), 0)
  assertStringIncludes(lines.join('\n'), 'owner@example.com  owner')
  const empty = openDatabase(':memory:')
  await migrate(empty)
  const out: string[] = []
  await runCli(['users'], empty, { log: (l) => out.push(l) })
  assertStringIncludes(out.join('\n'), 'No accounts yet')
})

Deno.test('cli: reset makes a link that the sign-in route accepts once, and works with any capitalisation', async () => {
  const { db, run, lines, auth } = await setup()
  assertEquals(await run('reset', 'Owner@Example.com'), 0)
  const link = lines.find((l) => l.startsWith('https://'))!
  const url = new URL(link)
  assertEquals(url.origin + url.pathname, 'https://deck.example.com/reset-password')
  assertEquals(url.searchParams.get('type'), 'recovery')
  const token = url.searchParams.get('token_hash')!

  const recover = () =>
    auth.handle(
      new Request('http://deck.test/api/auth/recover', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.9.9.9' },
        body: JSON.stringify({ token }),
      }),
    )
  assertEquals((await recover())!.status, 200)
  assertEquals((await recover())!.status === 200, false, 'a link works once')
  assert(db.prepare('SELECT used_at FROM reset_tokens').get())
})

Deno.test('cli: --url is used for the link, and an unknown email is refused', async () => {
  const { run, lines } = await setup()
  assertEquals(await run('reset', 'owner@example.com', '--url', 'https://other.example.org'), 0)
  assertStringIncludes(lines.join('\n'), 'https://other.example.org/reset-password?token_hash=')
  lines.length = 0
  assertEquals(await run('reset', 'nobody@example.com'), 1)
  assertStringIncludes(lines.join('\n'), 'no account for nobody@example.com')
})

Deno.test('cli: enable turns a disabled account back on; unknown commands print the help', async () => {
  const { db, run, auth, lines } = await setup()
  const id = (db.prepare('SELECT id FROM users').get() as { id: string }).id
  auth.setDisabled(id, true)
  assertEquals(await run('users'), 0)
  assertStringIncludes(lines.join('\n'), 'DISABLED')
  assertEquals(await run('enable', 'owner@example.com'), 0)
  assertEquals((db.prepare('SELECT disabled_at FROM users').get() as { disabled_at: string | null }).disabled_at, null)
  lines.length = 0
  assertEquals(await run('frobnicate'), 2)
  assertStringIncludes(lines.join('\n'), 'On Deck server tools')
})
