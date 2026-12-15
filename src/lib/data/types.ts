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
  update(id: string, patch: { name?: string; description?: string | null; rules?: string }): Promise<void>
  remove(id: string): Promise<void>
  /** Adds a library item at `position`; one already in the collection is left as it is. */
  addItem(collectionId: string, itemId: string, position: number): Promise<void>
  removeItem(collectionId: string, itemId: string): Promise<void>
  setPosition(collectionId: string, itemId: string, position: number): Promise<void>
  /** Replaces every title in the collection with these, in this order (smart collections). */
  replaceItems(collectionId: string, itemIds: string[]): Promise<void>
}

export interface DataLayer {
  notifications: NotificationsStore
  profile: ProfileStore
  shares: SharesStore
  collections: CollectionsStore
}
