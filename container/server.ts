// The self-host server (Stage 1 of docs/SELFHOST-PLAN.md): one Deno process that serves the app, hosts the Edge
// Function handlers, and keeps the install's secrets in the data volume.
//
//   npm run build:selfhost && deno run -A container/server.ts        → http://localhost:8080
//
// Settings (environment): PORT (8080), DATA_DIR (./data, the mounted volume in Docker), WEB_DIR (the built app),
// FUNCTIONS_DIR (the Edge Function sources), ONDECK_VERSION. For trying the app against an existing Supabase
// project, ONDECK_BACKEND_URL + ONDECK_ANON_KEY (both public values) are passed on to the app in /config.js.
import { fileURLToPath } from 'node:url'
import { loadSecrets } from './secrets.ts'
import { createFunctionHost } from './functions.ts'
import { migrate, openDatabase } from './db/migrate.ts'
import { serveStatic } from './static.ts'
import { createApi } from './api.ts'
import { createAuth } from './auth.ts'
import { setAuthenticator } from '../supabase/functions/_shared/http.ts'
import { setStore } from '../supabase/functions/_shared/store.ts'
import { createSqliteStore } from './functionStore.ts'
import { createScheduler } from './scheduler.ts'
import { refreshKeyshop } from './keyshop.ts'
import { checkNow, currentVersion, readState, setUpdater } from '../supabase/functions/_shared/updates.ts'
import { createUpdater } from './updater.ts'
import { RESTART_CODE } from './updateState.ts'
import { keyOrNull } from '../supabase/functions/_shared/keys.ts'

const here = new URL('.', import.meta.url)
const PORT = Number(Deno.env.get('PORT') ?? 8080)
const DATA_DIR = Deno.env.get('DATA_DIR') ?? 'data'
const WEB_DIR = Deno.env.get('WEB_DIR') ?? fileURLToPath(new URL('../dist-selfhost', here))
const FUNCTIONS_DIR = Deno.env.get('FUNCTIONS_DIR') ?? fileURLToPath(new URL('../supabase/functions', here))
const VERSION = Deno.env.get('ONDECK_VERSION') ?? 'dev'
const started = Date.now()

const json = (body: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } })

/** What the app reads before it starts (src/lib/supabase.ts → window.__ONDECK__). Never cached. */
function configScript(): Response {
  const url = Deno.env.get('ONDECK_BACKEND_URL')
  const anonKey = Deno.env.get('ONDECK_ANON_KEY')
  const config = { selfhost: true, version: VERSION, ...(url && anonKey ? { url, anonKey } : {}) }
  return new Response(`window.__ONDECK__=${JSON.stringify(config)}\n`, {
    headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}

if (import.meta.main) {
  await Deno.mkdir(DATA_DIR, { recursive: true })
  const secrets = await loadSecrets(DATA_DIR)
  console.log(
    secrets.created ? `Generated the install secrets in ${DATA_DIR}/secrets.json` : `Using the install secrets in ${DATA_DIR}/secrets.json`,
  )

  // The database: created on first start, brought up to date (with a backup first) on every start. If a migration
  // fails the error stops the server here, so it never runs on a half-migrated database.
  const database = openDatabase(`${DATA_DIR}/ondeck.sqlite`)
  const migrated = await migrate(database, { backupDir: `${DATA_DIR}/backups`, log: (m) => console.log(m) })
  if (migrated.applied.length === 0) console.log('The database is up to date')

  // The `daily` job calls the other functions over HTTP; here they are this same server.
  if (!Deno.env.get('FUNCTIONS_BASE_URL')) Deno.env.set('FUNCTIONS_BASE_URL', `http://127.0.0.1:${PORT}/functions/v1`)

  // The Edge Function handlers read and write through this store; here it is SQLite (hosted: Supabase).
  // Accounts: sign-in sessions in a cookie. The functions and the data API both ask it who is calling.
  const auth = createAuth(database, { allowedOrigins: (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',') })
  auth.cleanup()
  setInterval(() => auth.cleanup(), 3_600_000)
  setAuthenticator((req) => auth.userFromRequest(req))
  setStore(createSqliteStore(database, auth))
  const functions = createFunctionHost(FUNCTIONS_DIR)
  const api = createApi(database, async (req) => (await auth.userFromRequest(req))?.id ?? null)

  // Background work, in place of pg_cron: the `daily` function every 3 hours (release dates, availability, prices,
  // notifications) and the key-shop prices every 6 hours. SCHEDULER=off turns it off (for running a second copy).
  const scheduler =
    Deno.env.get('SCHEDULER') === 'off'
      ? null
      : createScheduler(database, [
          {
            name: 'daily',
            everyMs: 3 * 3_600_000,
            recordsItself: true,
            async run() {
              const res = await fetch(`http://127.0.0.1:${PORT}/functions/v1/daily`, {
                method: 'POST',
                headers: { 'x-job-secret': Deno.env.get('JOB_SECRET') ?? secrets.JOB_SECRET, 'content-type': 'application/json' },
                body: '{}',
                signal: AbortSignal.timeout(300_000),
              })
              if (!res.ok) throw new Error(`daily answered ${res.status}`)
              return (await res.json().catch(() => ({}))) as Record<string, unknown>
            },
          },
          {
            name: 'updates',
            everyMs: 24 * 3_600_000,
            async run() {
              if (!currentVersion() || !(await readState()).enabled) return null
              const state = await checkNow(null)
              if (state.error) throw new Error(state.error)
              return { latest: state.latest?.version ?? null }
            },
          },
          {
            name: 'keyshop',
            everyMs: 6 * 3_600_000,
            async run() {
              const key = await keyOrNull('GGDEALS_API_KEY')
              return key ? await refreshKeyshop(database, key) : null
            },
          },
        ])

  const server = Deno.serve(
    { port: PORT, hostname: '0.0.0.0', onListen: ({ port }) => console.log(`On Deck ${VERSION} listening on :${port}`) },
    async (req) => {
      const { pathname } = new URL(req.url)
      try {
        if (pathname === '/healthz')
          return json({
            ok: true,
            version: VERSION,
            backend: true,
            database: true,
            uptimeSeconds: Math.round((Date.now() - started) / 1000),
          })
        if (pathname === '/config.js') return configScript()
        if (pathname.startsWith('/functions/v1/')) return await functions.handle(req)
        const signIn = await auth.handle(req)
        if (signIn) return signIn
        const answered = await api(req)
        if (answered) return answered
        // The routes a backend will answer (Stage 2): not the app's pages, so a missing one is a plain 404.
        if (/^\/(rest|realtime|storage)\//.test(pathname)) return json({ error: 'backend_not_ready' }, 404)
        return await serveStatic(req, WEB_DIR)
      } catch (err) {
        console.error(err)
        return json({ error: 'internal_error' }, 500)
      }
    },
  )

  const shutdown = (code: number) =>
    void server.shutdown().then(() => {
      scheduler?.stop()
      database.close()
      Deno.exit(code)
    })
  const stop = () => shutdown(0)
  // "Update now" and "Roll back" ask for a restart with code 75; the launcher starts whichever code is now active.
  // Only under the launcher (the container's CMD): a bare `deno run server.ts` has nothing to restart it.
  if (Deno.env.get('ONDECK_LAUNCHER') === '1') {
    setUpdater(createUpdater({ db: database, dataDir: DATA_DIR, restart: () => void setTimeout(() => shutdown(RESTART_CODE), 800) }))
  }
  Deno.addSignalListener('SIGTERM', stop)
  Deno.addSignalListener('SIGINT', stop)
  await server.finished
}
