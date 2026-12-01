/**
 * Keeps the last copy of the library on this device (IndexedDB), so the app opens straight onto it and refreshes
 * in the background instead of waiting on the network. Only the signed-in library is kept; signing out wipes it.
 */
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import type { Query } from '@tanstack/react-query'

const DB = 'on-deck-cache'
const STORE = 'kv'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

let db: Promise<IDBDatabase> | null = null
const store = (mode: IDBTransactionMode) => (db ??= open()).then((d) => d.transaction(STORE, mode).objectStore(STORE))

const run = <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) =>
  store(mode).then(
    (s) =>
      new Promise<T>((resolve, reject) => {
        const req = fn(s)
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      }),
  )

const idbStorage = {
  getItem: (key: string) =>
    run<string | undefined>('readonly', (s) => s.get(key))
      .then((v) => v ?? null)
      .catch(() => null),
  setItem: (key: string, value: string) =>
    run('readwrite', (s) => s.put(value, key))
      .then(() => undefined)
      .catch(() => undefined),
  removeItem: (key: string) =>
    run('readwrite', (s) => s.delete(key))
      .then(() => undefined)
      .catch(() => undefined),
}

export const persister = createAsyncStoragePersister({ storage: idbStorage, key: 'query-cache', throttleTime: 2000 })

/** Bump when the shape of a cached item changes, so an old copy is dropped instead of misread. */
export const CACHE_BUSTER = 'library-v1'

/** Only the signed-in user's library (the sample is rebuilt on each visit). */
export const shouldKeep = (q: Query) => q.state.status === 'success' && q.queryKey[0] === 'library' && typeof q.queryKey[1] === 'string'

/** Sign-out: drop the copy on this device. */
export const clearOfflineCache = () => idbStorage.removeItem('query-cache')
