// The hosted driver: the same Supabase calls the app made before the data layer existed, moved here unchanged.
import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  CollectionRow,
  CollectionsStore,
  DataLayer,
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

export const createSupabaseData = (db: SupabaseClient): DataLayer => ({
  notifications: notifications(db),
  profile: profile(db),
  shares: shares(db),
  collections: collections(db),
})
