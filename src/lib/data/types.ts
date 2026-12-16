// The data layer's interface (Stage 2 of docs/SELFHOST-PLAN.md). App code asks for named operations here instead
// of calling Supabase directly; each backend supplies its own driver for the same interface:
//   - hosted: ./supabaseDriver.ts (the Supabase calls, unchanged)
//   - self-host: the container's API over SQLite (Stage 2c)
// A new query is added to the interface first, so the build fails until every driver has it.
//
// Rows keep the database's column names (snake_case), so both databases share one schema.

export interface NotificationRow {
  id: string
  title_id: string | null
  kind: string
  message: string
  created_at: string
  read_at: string | null
  cleared_at: string | null
  payload: { seed?: boolean } | null
}

export interface NotificationsStore {
  /** Newest first. `onlyUncleared`: just the ones still in the bell. */
  latest(opts: { onlyUncleared: boolean; limit: number }): Promise<NotificationRow[]>
  /** Marks these (or, with no ids, every unread one) as read, now. */
  markRead(ids?: string[]): Promise<void>
  /** Hides these from the bell (or, with `cleared: false`, brings them back). They aren't deleted. */
  setCleared(ids: string[], cleared: boolean): Promise<void>
  /** Cleared ones, and read ones last read before `fadedBefore`, newest first. */
  cleared(opts: { fadedBefore: string; limit: number }): Promise<NotificationRow[]>
  /** Puts one back in the bell; `markRead` also stamps it read now (one that had already faded away). */
  restore(id: string, opts: { markRead: boolean }): Promise<void>
}

export interface ProfileStore {
  /** The named columns of this person's profile (comma separated), or null when there's no profile row. */
  read(userId: string, columns: string): Promise<Record<string, unknown> | null>
  /** Saves these columns on this person's profile. */
  update(userId: string, patch: Record<string, unknown>): Promise<void>
  /** Saves the time zone only when it differs from the saved one (or none is saved). */
  setTimezoneIfChanged(userId: string, timezone: string): Promise<void>
}

export interface ShareLinkRow {
  id: string
  token: string
  media_type: string | null
  collection_id: string | null
  view: string | null
  expires_at: string | null
  created_at: string
}

export interface SharesStore {
  /** Links that haven't been turned off, newest first. */
  active(): Promise<ShareLinkRow[]>
  create(scope: { mediaType: string | null; collectionId: string | null; view: string | null }): Promise<ShareLinkRow>
  /** null = the link never expires. */
  setExpiry(id: string, expiresAt: string | null): Promise<void>
  /** Turns the link off for good. */
  revoke(id: string): Promise<void>
}

export interface CollectionRow {
  id: string
  name: string
  description: string | null
  rules: string | null
  created_at: string
  collection_items: { user_item_id: string; position: number; added_at: string }[]
}

export interface CollectionsStore {
  /** Oldest first, each with its titles. */
  list(): Promise<CollectionRow[]>
  create(input: { name: string; description: string | null; rules: string | null }): Promise<{ id: string }>
  update(id: string, patch: { name?: string; description?: string | null; rules?: string | null }): Promise<void>
  /** Backup export: every collection with its titles' ids, oldest first. */
  exportRows(): Promise<RawRow[]>
  /** Backup import: id, name, rules and title ids of every collection. */
  listForMerge(): Promise<RawRow[]>
  /** Adds titles at consecutive positions starting from `startPosition`. */
  addItems(collectionId: string, itemIds: string[], startPosition: number): Promise<void>
  remove(id: string): Promise<void>
  /** Adds a library item at `position`; one already in the collection is left as it is. */
  addItem(collectionId: string, itemId: string, position: number): Promise<void>
  removeItem(collectionId: string, itemId: string): Promise<void>
  setPosition(collectionId: string, itemId: string, position: number): Promise<void>
  /** Replaces every title in the collection with these, in this order (smart collections). */
  replaceItems(collectionId: string, itemIds: string[]): Promise<void>
}

export interface HistoryRow {
  id: string
  item_id: string
  kind: string
  at: string
  verdict: string | null
  favourite: boolean
  rated_at: string | null
  note: string | null
  detail: Record<string, unknown> | null
  source: string
}

export interface HistoryStore {
  /** Newest first. */
  list(): Promise<HistoryRow[]>
  add(entry: { itemId: string; kind: string; at: string; verdict: string | null; favourite: boolean; note: string | null }): Promise<void>
  update(id: string, patch: Record<string, unknown>): Promise<void>
  remove(id: string): Promise<void>
  /** Adds entries as they are (file import); returns the new ids. */
  insertMany(rows: Record<string, unknown>[]): Promise<string[]>
  /** Removes the entries the status trigger logged on its own (source "app") for one item. A failure is ignored. */
  removeAppEntries(itemId: string): Promise<void>
  removeMany(ids: string[]): Promise<void>
  /** Replaces all of one item's entries with these rows (empty = just clears them). */
  replaceForItem(itemId: string, rows: Record<string, unknown>[]): Promise<void>
}

export interface PushSubscriptionRow {
  id: string
  endpoint: string
  device: string | null
  created_at: string
  last_push_at: string | null
  ip?: string | null
  city?: string | null
  region?: string | null
  country?: string | null
}

export interface PushStore {
  /** This person's saved devices, newest first. */
  list(): Promise<PushSubscriptionRow[]>
  /** Saves a device. Returns false when that endpoint was already saved (not an error). */
  add(userId: string, sub: { endpoint: string; p256dh: string; auth: string; device: string }): Promise<boolean>
  removeByEndpoint(endpoint: string): Promise<void>
  removeById(id: string): Promise<void>
}

/** A row as the database returns it (the library reads and casts these to its own row types). */
export type RawRow = Record<string, unknown>

export interface ItemsStore {
  /** Every item in this person's library, newest first, each with its title. Reads past the server's page limit. */
  listAll(): Promise<RawRow[]>
  /** Stored where-to-watch answers for every title (movies/TV). A failed read gives what loaded, not an error. */
  availability(): Promise<RawRow[]>
  /** Puts a title in the library; one already there is left as it is. */
  ensure(titleId: string): Promise<void>
  /** Saves these columns on one item and hands back what the database stamped itself. */
  update(id: string, row: Record<string, unknown>): Promise<RawRow>
  /** Archives (a timestamp) or unarchives (null) these items. */
  setArchived(ids: string[], archivedAt: string | null): Promise<void>
  remove(ids: string[]): Promise<void>
  /** Backup export: every item with its title reference and history, the named columns only. */
  exportRows(itemColumns: string, historyColumns: string): Promise<RawRow[]>
  /** Every item's id with the title's source reference (media_type, source, source_id). */
  titleRefs(): Promise<RawRow[]>
  /** Adds one item with these columns, unless it's already there; returns its id, or null when it was already there. */
  addTracked(row: Record<string, unknown>): Promise<string | null>
  /** Saves these columns on one item (no read-back). */
  patch(id: string, row: Record<string, unknown>): Promise<void>
  /** Adds many items at once, leaving ones already there; returns how many were new. */
  insertMany(rows: Record<string, unknown>[]): Promise<number>
  /** Imports a title with a starting status; one already in the library is left as it is. */
  addImported(
    userId: string,
    titleId: string,
    start: { progress: string; owned: boolean; startedAt?: string; completedAt?: string },
  ): Promise<void>
  /** Takes one title out of this person's library. */
  removeByTitle(userId: string, titleId: string): Promise<void>
}

export interface ImportSkipsStore {
  /** Keys of the titles this person dismissed from import suggestions. */
  list(): Promise<string[]>
  /** Remembers these keys as dismissed (already-remembered ones are left alone). */
  skip(userId: string, keys: string[]): Promise<void>
  /** Forgets these keys. */
  unskip(keys: string[]): Promise<void>
}

/** The server-side functions (Edge Functions on hosted; the container's function host when self-hosted). */
export interface FunctionsStore {
  /** Same result shape as supabase-js: `error` is set when the call failed or the function returned an error. */
  // `any` like supabase-js, so callers keep reading results the way they always did (each call site names its own type).
  // oxlint-disable-next-line typescript/no-explicit-any
  invoke<T = any>(name: string, body?: unknown, opts?: { signal?: AbortSignal }): Promise<{ data: T | null; error: Error | null }>
}

export interface TitlesStore {
  /** The ids of titles already on this server for one source (`id`, `source_id`). A failed read gives nothing. */
  findIds(mediaType: string, source: string, sourceIds: string[]): Promise<{ id: string; source_id: string }[]>
}

export interface StatusStore {
  /** The latest run of one background job (job, ran_at, ok, summary), or null. */
  lastJobRun(job: string): Promise<RawRow | null>
  /** The newest value of one timestamp column in one table (null when empty). Table and column are fixed names. */
  newest(table: 'user_availability' | 'user_items', column: 'checked_at' | 'plex_checked_at'): Promise<string | null>
}

export interface CalendarFeedStore {
  /** This person's calendar link token, or null when they have none. */
  token(): Promise<string | null>
  /** Makes a link (`replace`: turns the old one off first) and returns its token. */
  create(userId: string, opts: { replace: boolean }): Promise<string>
}

/** What anyone with a share link can read (no sign-in): the list's details and its titles. */
export interface PublicShareStore {
  info(token: string): Promise<RawRow[]>
  rows(token: string): Promise<RawRow[]>
}

export interface PricesStore {
  /** The shared price cache for one region, every game. A failed read gives what loaded. */
  forCountry(countryCode: string): Promise<RawRow[]>
  /** One game's price in one region. */
  forTitle(titleId: string, countryCode: string): Promise<RawRow | null>
}

export interface AuthUser {
  id: string
  email?: string
}
export interface AuthSession {
  user: AuthUser
}

export interface AuthStore {
  /** The signed-in session kept on this device, or null. Also completes email-confirmation links. */
  getSession(): Promise<AuthSession | null>
  /** Calls back whenever the session changes (`event` is 'SIGNED_OUT' when it ends). Returns the unsubscribe. */
  onChange(listener: (event: string, session: AuthSession | null) => void): () => void
  /** Signs in; throws (with the server's `code`, e.g. 'invalid_credentials') when it fails. */
  signIn(email: string, password: string): Promise<{ userId: string; weakPasswordReasons: string[] }>
  /** Changes the signed-in person's password; throws when it fails. */
  /** `current` is the password in use now; a self-hosted server asks for it unless the person just signed in. */
  setPassword(password: string, current?: string): Promise<void>
  signOut(): Promise<void>
  /** Emails a password-reset link. */
  requestPasswordReset(email: string, redirectTo: string): Promise<void>
  /** The tokens a reset link carried in the address, if this page was opened from one (read once). */
  pendingRecovery(): { access_token: string; refresh_token: string } | null
  /** Signs in from the tokens a reset link carried; throws when they're no good. */
  recoverWithTokens(tokens: { access_token: string; refresh_token: string }): Promise<void>
  /** Signs in from the one-time code a reset link carried; throws when it's no good. */
  recoverWithCode(tokenHash: string): Promise<void>
  /** Self-host only: there is no email, so an admin makes reset links (the sign-in page says so). */
  resetByAdmin?: boolean
  /** Self-host only: true until the first account (the owner) has been made. */
  needsSetup?(): Promise<boolean>
  /** Self-host only: makes the first account and signs in as it. */
  setup?(email: string, password: string, name?: string): Promise<void>
}

export interface DataLayer {
  notifications: NotificationsStore
  profile: ProfileStore
  shares: SharesStore
  collections: CollectionsStore
  history: HistoryStore
  push: PushStore
  items: ItemsStore
  prices: PricesStore
  importSkips: ImportSkipsStore
  titles: TitlesStore
  auth: AuthStore
  status: StatusStore
  calendarFeed: CalendarFeedStore
  publicShare: PublicShareStore
  functions: FunctionsStore
}
