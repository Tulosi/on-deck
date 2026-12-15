// The hosted driver: the same Supabase calls the app made before the data layer existed, moved here unchanged.
import type { SupabaseClient } from '@supabase/supabase-js'
import { readAll } from '../readAll'
import type {
  CollectionRow,
  CollectionsStore,
  DataLayer,
  HistoryRow,
  FunctionsStore,
  HistoryStore,
  ImportSkipsStore,
  ItemsStore,
  PricesStore,
  TitlesStore,
  AuthStore,
  StatusStore,
  CalendarFeedStore,
  PublicShareStore,
  PushStore,
  RawRow,
  PushSubscriptionRow,
  NotificationRow,
  NotificationsStore,
  ProfileStore,
  ShareLinkRow,
  SharesStore,
} from './types'

const NOTIFICATION_COLUMNS = 'id, title_id, kind, message, created_at, read_at, cleared_at, payload'

const notifications = (db: SupabaseClient): NotificationsStore => ({
  async latest({ onlyUncleared, limit }) {
    let q = db.from('notifications').select(NOTIFICATION_COLUMNS)
    if (onlyUncleared) q = q.is('cleared_at', null)
    const { data, error } = await q.order('created_at', { ascending: false }).limit(limit)
    if (error) throw error
    return (data ?? []) as unknown as NotificationRow[]
  },
  async markRead(ids) {
    let q = db.from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null)
    if (ids) q = q.in('id', ids)
    const { error } = await q
    if (error) throw error
  },
  async setCleared(ids, cleared) {
    const { error } = await db
      .from('notifications')
      .update({ cleared_at: cleared ? new Date().toISOString() : null })
      .in('id', ids)
    if (error) throw error
  },
  async cleared({ fadedBefore, limit }) {
    const { data, error } = await db
      .from('notifications')
      .select(NOTIFICATION_COLUMNS)
      .or(`cleared_at.not.is.null,read_at.lt.${fadedBefore}`)
      .order('created_at', { ascending: false })
      .limit(limit)
    if (error) throw error
    return (data ?? []) as unknown as NotificationRow[]
  },
  async restore(id, { markRead }) {
    const { error } = await db
      .from('notifications')
      .update({ cleared_at: null, ...(markRead && { read_at: new Date().toISOString() }) })
      .eq('id', id)
    if (error) throw error
  },
})

const profile = (db: SupabaseClient): ProfileStore => ({
  async read(userId, columns) {
    const { data, error } = await db.from('profiles').select(columns).eq('user_id', userId).maybeSingle()
    if (error) throw error
    return (data as unknown as Record<string, unknown> | null) ?? null
  },
  async update(userId, patch) {
    const { error } = await db.from('profiles').update(patch).eq('user_id', userId)
    if (error) throw error
  },
  async setTimezoneIfChanged(userId, timezone) {
    await db.from('profiles').update({ timezone }).eq('user_id', userId).or(`timezone.is.null,timezone.neq."${timezone}"`)
  },
})

const SHARE_COLUMNS = 'id, token, media_type, collection_id, view, expires_at, created_at'

const shares = (db: SupabaseClient): SharesStore => ({
  async active() {
    const { data, error } = await db
      .from('share_links')
      .select(SHARE_COLUMNS)
      .is('revoked_at', null)
      .order('created_at', { ascending: false })
    if (error) throw error
    return (data ?? []) as unknown as ShareLinkRow[]
  },
  async create({ mediaType, collectionId, view }) {
    const { data, error } = await db
      .from('share_links')
      .insert({ media_type: mediaType, collection_id: collectionId, view })
      .select(SHARE_COLUMNS)
      .single()
    if (error) throw error
    return data as unknown as ShareLinkRow
  },
  async setExpiry(id, expiresAt) {
    const { error } = await db.from('share_links').update({ expires_at: expiresAt }).eq('id', id)
    if (error) throw error
  },
  async revoke(id) {
    const { error } = await db.from('share_links').update({ revoked_at: new Date().toISOString() }).eq('id', id)
    if (error) throw error
  },
})

const collections = (db: SupabaseClient): CollectionsStore => ({
  async list() {
    const { data, error } = await db
      .from('collections')
      .select('id, name, description, rules, created_at, collection_items(user_item_id, position, added_at)')
      .order('created_at', { ascending: true })
    if (error) throw error
    return (data ?? []) as unknown as CollectionRow[]
  },
  async create(input) {
    const { data, error } = await db.from('collections').insert(input).select('id').single()
    if (error) throw error
    return { id: data.id as string }
  },
  async update(id, patch) {
    const { error } = await db.from('collections').update(patch).eq('id', id)
    if (error) throw error
  },
  async remove(id) {
    const { error } = await db.from('collections').delete().eq('id', id)
    if (error) throw error
  },
  async addItem(collectionId, itemId, position) {
    const { error } = await db
      .from('collection_items')
      .upsert(
        { collection_id: collectionId, user_item_id: itemId, position },
        { onConflict: 'collection_id,user_item_id', ignoreDuplicates: true },
      )
    if (error) throw error
  },
  async removeItem(collectionId, itemId) {
    const { error } = await db.from('collection_items').delete().eq('collection_id', collectionId).eq('user_item_id', itemId)
    if (error) throw error
  },
  async setPosition(collectionId, itemId, position) {
    const { error } = await db.from('collection_items').update({ position }).eq('collection_id', collectionId).eq('user_item_id', itemId)
    if (error) throw error
  },
  async exportRows() {
    const { data, error } = await db
      .from('collections')
      .select('name, description, rules, created_at, collection_items(user_item_id, position, added_at)')
      .order('created_at')
    if (error) throw error
    return data as unknown as RawRow[]
  },
  async listForMerge() {
    const { data } = await db.from('collections').select('id, name, rules, collection_items(user_item_id)')
    return (data ?? []) as unknown as RawRow[]
  },
  async addItems(collectionId, itemIds, startPosition) {
    const { error } = await db
      .from('collection_items')
      .insert(itemIds.map((id, i) => ({ collection_id: collectionId, user_item_id: id, position: startPosition + i })))
    if (error) throw error
  },
  async replaceItems(collectionId, itemIds) {
    const gone = await db.from('collection_items').delete().eq('collection_id', collectionId)
    if (gone.error) throw gone.error
    if (itemIds.length) {
      const { error } = await db
        .from('collection_items')
        .insert(itemIds.map((id, position) => ({ collection_id: collectionId, user_item_id: id, position })))
      if (error) throw error
    }
  },
})

const history = (db: SupabaseClient): HistoryStore => ({
  async list() {
    const { data, error } = await db
      .from('history_entries')
      .select('id, item_id, kind, at, verdict, favourite, rated_at, note, detail, source')
      .order('at', { ascending: false })
    if (error) throw error
    return data as unknown as HistoryRow[]
  },
  async add(e) {
    const { error } = await db.from('history_entries').insert({
      item_id: e.itemId,
      kind: e.kind,
      at: e.at,
      verdict: e.verdict,
      favourite: e.favourite,
      note: e.note,
      source: 'manual',
    })
    if (error) throw error
  },
  async update(id, patch) {
    const { error } = await db.from('history_entries').update(patch).eq('id', id)
    if (error) throw error
  },
  async remove(id) {
    const { error } = await db.from('history_entries').delete().eq('id', id)
    if (error) throw error
  },
  async insertMany(rows) {
    const { data, error } = await db.from('history_entries').insert(rows).select('id')
    if (error) throw error
    return (data ?? []).map((r) => r.id as string)
  },
  async removeAppEntries(itemId) {
    await db.from('history_entries').delete().eq('item_id', itemId).eq('source', 'app')
  },
  async removeMany(ids) {
    const { error } = await db.from('history_entries').delete().in('id', ids)
    if (error) throw error
  },
  async replaceForItem(itemId, rows) {
    await db.from('history_entries').delete().eq('item_id', itemId)
    if (rows.length) {
      const { error } = await db.from('history_entries').insert(rows.map((r) => ({ item_id: itemId, ...r })))
      if (error) throw error
    }
  },
})

const push = (db: SupabaseClient): PushStore => ({
  async list() {
    // '*' so the list still loads if the location columns aren't there yet.
    const { data } = await db.from('push_subscriptions').select('*').order('created_at', { ascending: false })
    return (data ?? []) as unknown as PushSubscriptionRow[]
  },
  async add(userId, sub) {
    const { error } = await db.from('push_subscriptions').insert({ user_id: userId, ...sub })
    // Already saved (same endpoint) is fine.
    if (error && error.code === '23505') return false
    if (error) throw error
    return true
  },
  async removeByEndpoint(endpoint) {
    await db.from('push_subscriptions').delete().eq('endpoint', endpoint)
  },
  async removeById(id) {
    const { error } = await db.from('push_subscriptions').delete().eq('id', id)
    if (error) throw error
  },
})

/**
 * The title columns the app reads: everything but the movie release dates by country (titles.release_dates, the
 * largest part of a title, not used in the app yet) and the daily job's release_seen.
 */
const TITLE_COLUMNS =
  'id, media_type, source, source_id, title, year, cover_url, backdrop_url, genres, ratings, metadata, external_ids, release_date, refreshed_at'

const ITEM_COLUMNS = `id, owned, progress, verdict, favourite, priority, notes, current_season, current_episode, plex_sync, watch_source, plex_server, notify, rating_skipped, stalled_at, archived_at, completed_at, started_at, created_at, updated_at, last_activity_at, snoozed_until, past_completions, reading, season_overrides, episode_overrides, steam_playtime_minutes, steam_last_played, gog_playtime_minutes, gog_last_played, title:titles(${TITLE_COLUMNS})`

const items = (db: SupabaseClient): ItemsStore => ({
  async listAll() {
    const { data, error } = await readAll((from, to) =>
      db.from('user_items').select(ITEM_COLUMNS).order('created_at', { ascending: false }).order('id').range(from, to),
    )
    if (error) throw error
    return data as unknown as RawRow[]
  },
  async availability() {
    const { data } = await readAll((from, to) =>
      db
        .from('user_availability')
        .select('title_id, plex_status, jellyfin_status, plex_link, jellyfin_link, streaming, available, became_available_at, checked_at')
        .order('title_id')
        .range(from, to),
    )
    return data as unknown as RawRow[]
  },
  async ensure(titleId) {
    const { error } = await db.from('user_items').upsert({ title_id: titleId }, { onConflict: 'user_id,title_id', ignoreDuplicates: true })
    if (error) throw error
  },
  async update(id, row) {
    const { data, error } = await db
      .from('user_items')
      .update(row)
      .eq('id', id)
      .select('updated_at, last_activity_at, started_at, completed_at, stalled_at')
      .single()
    if (error) throw error
    return data as unknown as RawRow
  },
  async setArchived(ids, archivedAt) {
    const { error } = await db.from('user_items').update({ archived_at: archivedAt }).in('id', ids)
    if (error) throw error
  },
  async remove(ids) {
    const { error } = await db.from('user_items').delete().in('id', ids)
    if (error) throw error
  },
  async exportRows(itemColumns, historyColumns) {
    const { data, error } = await db
      .from('user_items')
      .select(`id, ${itemColumns}, title:titles(media_type, source, source_id, title, year), history:history_entries(${historyColumns})`)
    if (error) throw error
    return (data ?? []) as unknown as RawRow[]
  },
  async titleRefs() {
    const { data, error } = await db.from('user_items').select('id, title:titles(media_type, source, source_id)')
    if (error) throw error
    return (data ?? []) as unknown as RawRow[]
  },
  async addTracked(row) {
    const { data, error } = await db
      .from('user_items')
      .upsert(row, { onConflict: 'user_id,title_id', ignoreDuplicates: true })
      .select('id')
      .maybeSingle()
    if (error) throw error
    return (data?.id as string | undefined) ?? null
  },
  async patch(id, row) {
    const { error } = await db.from('user_items').update(row).eq('id', id)
    if (error) throw error
  },
  async insertMany(rows) {
    const { data, error } = await db
      .from('user_items')
      .upsert(rows, { onConflict: 'user_id,title_id', ignoreDuplicates: true })
      .select('id, title_id')
    if (error) throw error
    return data?.length ?? 0
  },
  async addImported(userId, titleId, start) {
    const { error } = await db.from('user_items').upsert(
      {
        user_id: userId,
        title_id: titleId,
        progress: start.progress,
        owned: start.owned,
        ...(start.startedAt ? { started_at: start.startedAt } : {}),
        ...(start.completedAt ? { completed_at: start.completedAt } : {}),
      },
      { onConflict: 'user_id,title_id', ignoreDuplicates: true },
    )
    if (error) throw error
  },
  async removeByTitle(userId, titleId) {
    const { error } = await db.from('user_items').delete().eq('title_id', titleId).eq('user_id', userId)
    if (error) throw error
  },
})

const importSkips = (db: SupabaseClient): ImportSkipsStore => ({
  async list() {
    const { data, error } = await db.from('import_skips').select('key')
    if (error) throw error
    return (data ?? []).map((r) => r.key as string)
  },
  async skip(userId, keys) {
    for (let i = 0; i < keys.length; i += 200) {
      const { error } = await db.from('import_skips').upsert(
        keys.slice(i, i + 200).map((key) => ({ user_id: userId, key })),
        { onConflict: 'user_id,key', ignoreDuplicates: true },
      )
      if (error) throw error
    }
  },
  async unskip(keys) {
    const { error } = await db.from('import_skips').delete().in('key', keys)
    if (error) throw error
  },
})

const functions = (db: SupabaseClient): FunctionsStore => ({
  async invoke(name, body, opts) {
    const { data, error } = await db.functions.invoke(name, { body: body as Record<string, unknown> | undefined, signal: opts?.signal })
    return { data: (data ?? null) as never, error }
  },
})

const titles = (db: SupabaseClient): TitlesStore => ({
  async findIds(mediaType, source, sourceIds) {
    const { data } = await db
      .from('titles')
      .select('id, source_id')
      .eq('media_type', mediaType)
      .eq('source', source)
      .in('source_id', sourceIds)
    return (data ?? []) as { id: string; source_id: string }[]
  },
})

const status = (db: SupabaseClient): StatusStore => ({
  async lastJobRun(job) {
    const { data } = await db
      .from('job_runs')
      .select('job, ran_at, ok, summary')
      .eq('job', job)
      .order('ran_at', { ascending: false })
      .limit(1)
    return (data?.[0] as unknown as RawRow | undefined) ?? null
  },
  async newest(table, column) {
    const { data } = await db.from(table).select(column).order(column, { ascending: false, nullsFirst: false }).limit(1)
    return ((data?.[0] as unknown as Record<string, string> | undefined)?.[column] as string | undefined) ?? null
  },
})

const calendarFeed = (db: SupabaseClient): CalendarFeedStore => ({
  async token() {
    const { data, error } = await db.from('calendar_feeds').select('token').maybeSingle()
    if (error) throw error
    return (data?.token as string | undefined) ?? null
  },
  async create(userId, { replace }) {
    if (replace) {
      const { error } = await db.from('calendar_feeds').delete().eq('user_id', userId)
      if (error) throw error
    }
    const { data, error } = await db.from('calendar_feeds').insert({ user_id: userId }).select('token').single()
    if (error) throw error
    return data.token as string
  },
})

const publicShare = (db: SupabaseClient): PublicShareStore => ({
  async info(token) {
    const { data, error } = await db.rpc('get_share_info', { share_token: token })
    if (error) throw error
    return (data ?? []) as RawRow[]
  },
  async rows(token) {
    const { data, error } = await db.rpc('get_shared_list', { share_token: token })
    if (error) throw error
    return (data ?? []) as RawRow[]
  },
})

const auth = (
  db: SupabaseClient,
  requestReset: (email: string, redirectTo: string) => Promise<void>,
  recoveryTokens: { access_token: string; refresh_token: string } | null,
): AuthStore => ({
  pendingRecovery: () => recoveryTokens,
  async getSession() {
    const { data } = await db.auth.getSession()
    return data.session
  },
  onChange(listener) {
    const { data } = db.auth.onAuthStateChange((event, session) => listener(event, session))
    return () => data.subscription.unsubscribe()
  },
  async signIn(email, password) {
    const { data, error } = await db.auth.signInWithPassword({ email, password })
    if (error) throw error
    return { userId: data.user.id, weakPasswordReasons: data.weakPassword?.reasons ?? [] }
  },
  async setPassword(password) {
    const { error } = await db.auth.updateUser({ password })
    if (error) throw error
  },
  async signOut() {
    await db.auth.signOut()
  },
  requestPasswordReset: requestReset,
  async recoverWithTokens(tokens) {
    const { error } = await db.auth.setSession(tokens)
    if (error) throw error
  },
  async recoverWithCode(tokenHash) {
    const { error } = await db.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' })
    if (error) throw error
  },
})

const prices = (db: SupabaseClient): PricesStore => ({
  async forCountry(countryCode) {
    // The price cache is shared by everyone on this server, so it can pass 1000 rows: read it in pages.
    const { data } = await readAll((from, to) =>
      db.from('game_prices').select('*').eq('country_code', countryCode.toUpperCase()).order('title_id').range(from, to),
    )
    return data as unknown as RawRow[]
  },
  async forTitle(titleId, countryCode) {
    const { data } = await db
      .from('game_prices')
      .select('*')
      .eq('title_id', titleId)
      .eq('country_code', countryCode.toUpperCase())
      .maybeSingle()
    return (data as unknown as RawRow | null) ?? null
  },
})

export const createSupabaseData = (
  db: SupabaseClient,
  requestReset: (email: string, redirectTo: string) => Promise<void> = () => Promise.reject(new Error('password reset is not set up')),
  recoveryTokens: { access_token: string; refresh_token: string } | null = null,
): DataLayer => ({
  notifications: notifications(db),
  profile: profile(db),
  shares: shares(db),
  collections: collections(db),
  history: history(db),
  push: push(db),
  items: items(db),
  prices: prices(db),
  importSkips: importSkips(db),
  titles: titles(db),
  auth: auth(db, requestReset, recoveryTokens),
  status: status(db),
  calendarFeed: calendarFeed(db),
  publicShare: publicShare(db),
  functions: functions(db),
})
