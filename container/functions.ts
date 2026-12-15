// Runs the Edge Function handlers (supabase/functions/<name>/index.ts) inside this one process.
// Each function ends with `serve(handler)` from _shared/http.ts. On Supabase that starts its own listener; here the
// host sets globalThis.__ONDECK_HOST__ first, so serve() hands the handler over instead. The function files are the
// same ones the hosted version deploys (see "Mirror map" in docs/SELFHOST-PLAN.md).

import { pathToFileURL } from 'node:url'

type Handler = (req: Request) => Promise<Response>

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function createFunctionHost(dir: string) {
  const loaded = new Map<string, Promise<Handler>>()
  // Functions are loaded one at a time: each load sets the hook and reads back what its file registered.
  let queue: Promise<unknown> = Promise.resolve()

  function load(name: string): Promise<Handler> {
    let one = loaded.get(name)
    if (!one) {
      one = (queue = queue.then(async () => {
        let registered: Handler | null = null
        const slot = globalThis as { __ONDECK_HOST__?: (h: Handler) => void }
        slot.__ONDECK_HOST__ = (h) => void (registered = h)
        try {
          await import(pathToFileURL(`${dir}/${name}/index.ts`).href)
        } finally {
          delete slot.__ONDECK_HOST__
        }
        if (!registered) throw new Error(`function_not_registered:${name}`)
        return registered as Handler
      })) as Promise<Handler>
      // A failed load is forgotten, so fixing the cause (a missing secret, say) works without a restart.
      one.catch(() => loaded.delete(name))
      loaded.set(name, one)
    }
    return one
  }

  const reply = (status: number, error: string) =>
    new Response(JSON.stringify({ error }), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

  return {
    /** Routes /functions/v1/<name>[/…] to that function's handler. */
    async handle(req: Request): Promise<Response> {
      const name = new URL(req.url).pathname.split('/')[3] ?? ''
      if (!NAME.test(name)) return reply(404, 'unknown_function')
      try {
        await Deno.stat(`${dir}/${name}/index.ts`)
      } catch {
        return reply(404, 'unknown_function')
      }
      try {
        return await (
          await load(name)
        )(req)
      } catch (err) {
        console.error(`function ${name} failed to start`, err)
        return reply(500, 'function_failed')
      }
    },
  }
}
