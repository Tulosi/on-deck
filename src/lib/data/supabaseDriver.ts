// The hosted driver: the same Supabase calls the app made before the data layer existed, moved here unchanged.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { DataLayer, NotificationRow, NotificationsStore, ProfileStore } from './types'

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
  async setTimezoneIfChanged(userId, timezone) {
    await db.from('profiles').update({ timezone }).eq('user_id', userId).or(`timezone.is.null,timezone.neq."${timezone}"`)
  },
})

export const createSupabaseData = (db: SupabaseClient): DataLayer => ({ notifications: notifications(db), profile: profile(db) })
