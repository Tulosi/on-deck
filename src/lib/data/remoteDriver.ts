// The self-host driver in the browser (Stage 2c of docs/SELFHOST-PLAN.md): every data-layer call becomes one request to
// the container's API (container/api.ts), which runs it over SQLite as the signed-in person. Nothing here knows what a
// store does; it only forwards the call, so a new operation in types.ts needs no change in this file.
import type { AuthStore, DataLayer, FunctionsStore } from './types'

export type RemoteOptions = {
  /** Where the container is; empty = the page's own origin. */
  baseUrl?: string
  /** Sent with every call (the person's session, from Stage 2d). */
  headers?: () => Record<string, string>
  /** Called when the container says the person isn't signed in (the session ended). */
  onSignedOut?: () => void
  fetch?: typeof fetch
}

/** What a failed call throws: `code` is the container's error name (`not_signed_in`, `already_exists`, …). */
export class RemoteError extends Error {
  constructor(
    public code: string,
    public status: number,
  ) {
    super(code)
    this.name = 'RemoteError'
  }
}

const STORE_NAMES = [
  'notifications',
  'profile',
  'shares',
  'collections',
  'history',
  'push',
  'items',
  'prices',
  'importSkips',
  'titles',
  'status',
  'calendarFeed',
] as const

export function createRemoteData(auth: AuthStore, functions: FunctionsStore, opts: RemoteOptions = {}): DataLayer {
  const doFetch = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a))
  async function post(path: string, body: unknown) {
    const res = await doFetch(`${opts.baseUrl ?? ''}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...opts.headers?.() },
      body: JSON.stringify(body),
    })
    const payload = (await res.json().catch(() => ({}))) as { result?: unknown; error?: string }
    if (!res.ok) {
      if (res.status === 401) opts.onSignedOut?.()
      throw new RemoteError(payload.error ?? 'request_failed', res.status)
    }
    return payload.result ?? null
  }
  // A store is any object whose every property is a function that sends its name and arguments to the container.
  const storeProxy = (store: string) =>
    new Proxy(
      {},
      {
        get: (_t, method) =>
          typeof method === 'string' && method !== 'then' ? (...args: unknown[]) => post('/api/data', { store, method, args }) : undefined,
      },
    )
  const publicShare = new Proxy(
    {},
    {
      get: (_t, method) =>
        typeof method === 'string' && method !== 'then' ? (token: string) => post('/api/public', { method, args: [token] }) : undefined,
    },
  )
  const layer: Record<string, unknown> = { auth, functions, publicShare }
  for (const name of STORE_NAMES) layer[name] = storeProxy(name)
  return layer as unknown as DataLayer
}
