// What the functions ask of the database (Stage 2c of docs/SELFHOST-PLAN.md). Function code calls these named
// operations instead of the Supabase client, so each backend supplies its own implementation of the same interface:
//   - hosted: ./storeSupabase.ts (the Supabase calls, unchanged; the default)
//   - self-host: container/functionStore.ts over SQLite, installed at start with setStore()
// A new query is added here first, so both implementations have to answer it.
import { admin } from './http.ts'
import { createSupabaseStore } from './storeSupabase.ts'

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>

export type SyncColumn = 'plex_synced_at' | 'jellyfin_synced_at' | 'steam_synced_at' | 'gog_synced_at'

export interface ServerStore {
  titles: {
    /** The id of the title with this source reference, or null. */
    idBySource(mediaType: string, source: string, sourceId: string): Promise<string | null>
  }
  items: {
    /** Moves one person's library entry's last_activity_at forward to `iso`; never backwards. Failures are ignored. */
    raiseLastActivity(userId: string, titleId: string, iso: string): Promise<void>
  }
  profiles: {
    /** Sets `column` to `nowIso` unless it was set after `olderThanIso`. Failures are ignored. */
    stampSynced(userId: string, column: SyncColumn, nowIso: string, olderThanIso: string): Promise<void>
    /** The named columns ("a, b") of this person's profile, or null when there's no profile row. */
    read(userId: string, columns: string): Promise<Row | null>
  }
  integrations: {
    /** The named plain columns of this person's integration row, or null. Throws when the read fails. */
    read(userId: string, columns: string[]): Promise<Row | null>
    /** Every secret this person has saved, by name (plex_token, jellyfin_token, jellyfin_seerr_key). Throws on failure. */
    secrets(userId: string): Promise<Record<string, string>>
    /** Saves one secret; null removes it. Throws on failure. */
    setSecret(userId: string, name: string, value: string | null): Promise<void>
    /** Makes the row when there isn't one, then sets these columns. Throws on failure. */
    upsert(userId: string, fields: Row): Promise<void>
    /** Sets these columns on the existing row. Throws on failure. */
    update(userId: string, fields: Row): Promise<void>
  }
  /** The service keys saved in Admin → Services (encrypted). Throws when unreadable. */
  appSecrets: { list(): Promise<{ name: string; ciphertext: string; iv: string }[]> }
  settings: {
    get(key: string): Promise<unknown | null>
    set(key: string, value: unknown, by: string): Promise<void>
  }
  accounts: {
    /** Makes an account (email confirmed). Throws the backend's own error (people.ts turns it into plain words). */
    create(a: { email: string; password: string; name: string | null }): Promise<string>
    /** Sets the profile's role, flag and name; throws on failure. */
    setProfile(userId: string, p: { role: string; mustChangePassword: boolean; displayName?: string }): Promise<void>
    remove(userId: string): Promise<void>
    displayName(userId: string): Promise<string | null>
  }
  pushSubscriptions: {
    /** This person's devices (an unreadable list is an empty one). */
    forUser(userId: string): Promise<{ id: string; endpoint: string; p256dh: string; auth: string }[]>
    remove(id: string): Promise<void>
    markPushed(id: string, iso: string): Promise<void>
  }
}

let current: ServerStore | null = null

/** The self-host server installs its own implementation here before any function runs. */
export function setStore(s: ServerStore) {
  current = s
}

export function store(): ServerStore {
  return (current ??= createSupabaseStore(admin))
}
