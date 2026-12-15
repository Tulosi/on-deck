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
  /** Saves the time zone only when it differs from the saved one (or none is saved). */
  setTimezoneIfChanged(userId: string, timezone: string): Promise<void>
}

export interface DataLayer {
  notifications: NotificationsStore
  profile: ProfileStore
}
