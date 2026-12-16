// What the functions ask of the database (Stage 2c of docs/SELFHOST-PLAN.md). Function code calls these named
// operations instead of the Supabase client, so each backend supplies its own implementation of the same interface:
//   - hosted: ./storeSupabase.ts (the Supabase calls, unchanged; the default)
//   - self-host: container/functionStore.ts over SQLite, installed at start with setStore()
// A new query is added here first, so both implementations have to answer it.
import { admin } from './http.ts'
import { createSupabaseStore } from './storeSupabase.ts'

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>

export interface InviteRow {
  id: string
  email: string | null
  name: string | null
  note: string | null
  role: string
  created_by: string | null
  created_at?: string
  expires_at: string
  used_at: string | null
  cancelled_at: string | null
}
export interface SealedInvite {
  token_cipher: string
  token_iv: string
  expires_at: string
  used_at: string | null
  cancelled_at: string | null
}

export type SyncColumn = 'plex_synced_at' | 'jellyfin_synced_at' | 'steam_synced_at' | 'gog_synced_at'

export interface ServerStore {
  titles: {
    /** The columns the daily check reads for these titles. Throws on failure. */
    forDaily(ids: string[]): Promise<Row[]>
    /** Remembers which release events the daily check has already seen (best effort). */
    setReleaseSeen(id: string, seen: unknown): Promise<void>
    /** Stores the title's outside ids (best effort). */
    setExternalIds(titleId: string, ids: Row): Promise<void>
    /** id, media_type, external_ids and metadata of these titles (a failed read gives none). */
    forPricing(ids: string[]): Promise<Row[]>
    /** Saves a title (made if new, updated if its source reference is already there) and returns the saved row. Throws on failure. */
    save(row: Row): Promise<Row>
    /** The cached review scores of one title, or null. */
    ratingsOf(mediaType: string, source: string, sourceId: string): Promise<Row | null>
    /** The IGDB game saved with this Steam app id, or null. */
    gameBySteamAppId(appId: string): Promise<Row | null>
    /** A game saved from Steam alone becomes this IGDB game (same row). Failures are logged, not thrown. */
    adoptAsIgdb(titleId: string, igdbId: string): Promise<void>
    /** The id of the title with this source reference, or null. */
    idBySource(mediaType: string, source: string, sourceId: string): Promise<string | null>
  }
  items: {
    /** Moves one person's library entry's last_activity_at forward to `iso`; never backwards. Failures are ignored. */
    raiseLastActivity(userId: string, titleId: string, iso: string): Promise<void>
    /** The library entries (not archived) of one person with the details a calendar needs. Throws on failure. */
    /** One person's library entries with their title, for a Steam or GOG sync; `titleIds` narrows it. Throws on failure. */
    syncRows(userId: string, store: 'steam' | 'gog', titleIds?: string[]): Promise<Row[]>
    /** Saves these columns on one of this person's entries. Throws on failure. */
    patch(userId: string, id: string, patch: Row): Promise<void>
    /** The titles (id, media_type, source, source_id) in one person's library. Throws on failure. */
    titleRefs(userId: string): Promise<Row[]>
    /** The titles (id, media_type, external_ids, metadata) in one person's library. Throws on failure. */
    titleDetails(userId: string): Promise<Row[]>
    /** Everything on anyone's list except Dropped and archived (user_id, title_id, progress, owned, notify). Throws on failure. */
    activeForDaily(): Promise<Row[]>
    /** Up to 40 of one person's titles that Plex / Jellyfin should be asked about, least recently checked first. */
    plexCandidates(userId: string): Promise<Row[]>
    /** Every title in one person's library (archived included) with its source reference and outside ids. */
    libraryTitles(userId: string): Promise<Row[]>
    forCalendar(userId: string): Promise<{ progress: string; title: Row | null }[]>
  }
  profiles: {
    /** What the daily check reads about these people (time zone, region, last check, alert settings). */
    forDaily(userIds: string[]): Promise<Row[]>
    /** The person's role, or null when they have no profile. Throws when the read fails. */
    role(userId: string): Promise<string | null>
    /** Everyone's profile (id, name, role, whether a new password is needed). Throws on failure. */
    listAll(): Promise<{ user_id: string; display_name: string | null; role: string; must_change_password: boolean }[]>
    /** Sets one person's role. Throws on failure. */
    setRole(userId: string, role: string): Promise<void>
    /** Sets `column` to `nowIso` unless it was set after `olderThanIso`. Failures are ignored. */
    stampSynced(userId: string, column: SyncColumn, nowIso: string, olderThanIso: string): Promise<void>
    /** Saves these columns on one person's profile. Throws on failure. */
    update(userId: string, patch: Row): Promise<void>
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
    set(key: string, value: unknown, by: string | null): Promise<void>
  }
  accounts: {
    /** Everyone with an account. Throws on failure. */
    listPeople(): Promise<{ id: string; email: string | null; createdAt: string; lastSignInAt: string | null; disabled: boolean }[]>
    /** One account, or null when it doesn't exist. */
    person(id: string): Promise<{ id: string; email: string | null } | null>
    /** A link that lets this person choose a new password. Throws on failure. */
    resetLink(email: string, redirectTo: string | undefined): Promise<string>
    /** Turns an account off (and ends its sessions) or back on. Throws on failure. */
    setDisabled(id: string, disabled: boolean): Promise<void>
    /** Deletes the account and everything of theirs. Throws on failure. */
    delete(id: string): Promise<void>
    /** Hands the Owner role from one person to another. Throws on failure. */
    transferOwnership(from: string, to: string): Promise<void>
    /** How many titles each person has in their library (a count only). Throws on failure. */
    titleCounts(): Promise<{ user_id: string; titles: number }[]>
    /** Makes an account (email confirmed). Throws the backend's own error (people.ts turns it into plain words). */
    create(a: { email: string; password: string; name: string | null }): Promise<string>
    /** Sets the profile's role, flag and name; throws on failure. */
    setProfile(userId: string, p: { role: string; mustChangePassword: boolean; displayName?: string }): Promise<void>
    /** Takes back an account made a moment ago (best effort). */
    remove(userId: string): Promise<void>
    displayName(userId: string): Promise<string | null>
  }
  invites: {
    /** The invite with this token hash, or null. Throws on failure. */
    byTokenHash(hash: string): Promise<InviteRow | null>
    /** Marks it used now, only if it is still open; true when this call got it. Throws on failure. */
    claim(id: string, nowIso: string): Promise<boolean>
    /** Notes who joined with it (best effort). */
    setUsedBy(id: string, userId: string): Promise<void>
    /** Opens it again after a failed sign-up (best effort). */
    release(id: string): Promise<void>
    /** Invites not yet used or cancelled, newest first. Throws on failure. */
    listOpen(): Promise<InviteRow[]>
    create(row: Row): Promise<{ id: string; expires_at: string }>
    /** The sealed token and the dates that decide whether it is still open, or null. */
    sealed(id: string): Promise<SealedInvite | null>
    /** Cancels an invite that wasn't used. Throws on failure. */
    cancel(id: string, nowIso: string): Promise<void>
  }
  /** Admin → Services: the saved keys (encrypted) and the last check of each service. */
  services: {
    savedKeys(): Promise<{ name: string; last4: string; saved_at: string }[]>
    saveKeys(rows: Row[]): Promise<void>
    removeKeys(names: string[]): Promise<void>
    statuses(): Promise<{ service: string; state: string; message: string; checked_at: string; expires_at: string | null }[]>
    saveStatus(row: Row): Promise<void>
    /** Best effort. */
    removeStatus(service: string): Promise<void>
  }
  /** Where-to-watch answers, one per person and title. */
  availability: {
    /** The titles of this person that are available somewhere, with when and where they became so. Throws on failure. */
    availableFor(userId: string, titleIds: string[]): Promise<Row[]>
    /** What is already saved for this person (title_id, available, checked_at, plex_status, jellyfin_status). */
    existing(userId: string): Promise<Row[]>
    /** Saves rows that all name the same columns; a column a row doesn't name keeps its value. Throws on failure. */
    upsert(rows: Row[]): Promise<void>
  }
  /** The shared price cache. */
  prices: {
    /** Every price of these titles in one region. Throws on failure. */
    forTitles(country: string, titleIds: string[]): Promise<Row[]>
    /** When each of these titles' prices were fetched for a region (title_id, fetched_at). */
    fetchedAt(country: string, titleIds: string[]): Promise<Row[]>
    /** Saves rows that all name the same columns. Throws on failure. */
    upsert(rows: Row[]): Promise<void>
  }
  notifications: {
    /** This person's latest price alerts (title_id, kind, payload, created_at), newest first. Throws on failure. */
    recentPriceAlerts(userId: string): Promise<Row[]>
    /** Adds alerts, skipping ones already sent (same user and dedup key); returns the ones actually added. Throws on failure. */
    addNew(alerts: Row[]): Promise<{ id: string; title_id: string | null; kind: string; message: string; read_at: string | null }[]>
  }
  importSkips: {
    /** The keys this person dismissed from import suggestions. */
    keys(userId: string): Promise<string[]>
  }
  jobs: {
    /** Notes one run of a background job. */
    record(job: string, ok: boolean, summary: unknown): Promise<void>
  }
  calendarFeeds: { userIdByToken(token: string): Promise<string | null> }
  pushSubscriptions: {
    /** One device of this person by its endpoint (with where it was last seen), or null. */
    byEndpoint(userId: string, endpoint: string): Promise<{ id: string; ip: string | null; seen_at: string | null } | null>
    /** Notes where and when a device was last seen (best effort). */
    setSeen(id: string, patch: Row): Promise<void>
    /** How many devices this person has (null when unreadable). */
    count(userId: string): Promise<number | null>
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
