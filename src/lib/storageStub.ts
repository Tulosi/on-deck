// On Deck doesn't use Supabase file storage, but supabase-js builds a storage client whenever it starts, which put
// its code in every first load. vite.config.ts points '@supabase/storage-js' here instead (like realtimeStub.ts).
// If file storage is ever wanted, remove that alias.
export class StorageApiError extends Error {}
export class StorageClient {
  constructor(_url?: string, _headers?: unknown, _fetch?: unknown, _options?: unknown) {}
  from(): never {
    throw new Error('File storage is turned off in this build (see src/lib/storageStub.ts).')
  }
}
