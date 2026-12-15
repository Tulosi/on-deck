// Run with:  deno test --allow-read --allow-write --allow-env container/
import { assert, assertEquals, assertNotEquals } from 'jsr:@std/assert@1'
import { loadSecrets } from './secrets.ts'
import { resolveFile, serveStatic } from './static.ts'
import { createFunctionHost } from './functions.ts'

Deno.test('secrets: made once, kept, owner-only, put in the environment', async () => {
  const dir = await Deno.makeTempDir()
  for (const k of ['APP_SECRET', 'JOB_SECRET', 'VAPID_PRIVATE_JWK', 'VAPID_PUBLIC_KEY']) Deno.env.delete(k)
  const first = await loadSecrets(dir)
  assert(first.created)
  assertEquals(atob(first.APP_SECRET).length, 32) // the length crypto.ts requires
  assert(first.JOB_SECRET.length >= 32)
  assertEquals(JSON.parse(first.VAPID_PRIVATE_JWK).crv, 'P-256')
  assertEquals(Deno.env.get('APP_SECRET'), first.APP_SECRET)
  assertEquals((await Deno.stat(`${dir}/secrets.json`)).mode! & 0o777, 0o600)
  Deno.env.delete('APP_SECRET')
  const again = await loadSecrets(dir)
  assert(!again.created)
  assertEquals(again.APP_SECRET, first.APP_SECRET)
  // A value the admin sets in the environment wins over the saved one.
  Deno.env.set('JOB_SECRET', 'from-the-environment')
  await loadSecrets(dir)
  assertEquals(Deno.env.get('JOB_SECRET'), 'from-the-environment')
})

Deno.test('static: stays inside the app folder, falls back to the app for page addresses only', async () => {
  const root = await Deno.makeTempDir()
  await Deno.writeTextFile(`${root}/index.html`, '<html>app</html>')
  await Deno.mkdir(`${root}/assets`)
  await Deno.writeTextFile(`${root}/assets/a-1.js`, 'x')
  assertEquals(await resolveFile(root, '/../secret'), null)
  assertEquals(await resolveFile(root, '/%2e%2e/secret'), null)
  assertEquals(await resolveFile(root, '/assets/a-1.js'), `${root}/assets/a-1.js`)
  const get = (path: string, init?: RequestInit) => serveStatic(new Request(`http://x${path}`, init), root)
  const page = await get('/library')
  assertEquals(page.status, 200)
  assertEquals(await page.text(), '<html>app</html>')
  assertEquals((await get('/')).headers.get('cache-control'), 'no-cache')
  assertEquals((await get('/assets/a-1.js')).headers.get('cache-control'), 'public, max-age=31536000, immutable')
  assertEquals((await get('/missing.png')).status, 404)
  assertEquals((await get('/', { method: 'POST' })).status, 405)
})

Deno.test('functions: the host hands each file its own handler and rejects odd names', async () => {
  const dir = await Deno.makeTempDir()
  for (const name of ['one', 'two']) {
    await Deno.mkdir(`${dir}/${name}`)
    await Deno.writeTextFile(
      `${dir}/${name}/index.ts`,
      `(globalThis as any).__ONDECK_HOST__((req: Request) => Promise.resolve(new Response('${name}:' + new URL(req.url).pathname)))\n`,
    )
  }
  const host = createFunctionHost(dir)
  const call = async (path: string) => host.handle(new Request(`http://x/functions/v1/${path}`))
  assertEquals(await (await call('one')).text(), 'one:/functions/v1/one')
  assertEquals(await (await call('two/extra')).text(), 'two:/functions/v1/two/extra')
  assertEquals(await (await call('one')).text(), 'one:/functions/v1/one') // loaded once, reused
  assertEquals((await call('nope')).status, 404)
  assertEquals((await call('..%2fone')).status, 404)
  assertNotEquals((await call('One')).status, 200)
})
