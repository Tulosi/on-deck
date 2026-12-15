// The hosted implementation of ServerStore: the Supabase calls the functions made before the store existed, moved
// here unchanged. `client` is the service-role client (it bypasses Row Level Security, as the functions always did).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import type { ServerStore, SyncColumn } from './store.ts'

const SYNC_COLUMNS: SyncColumn[] = ['plex_synced_at', 'jellyfin_synced_at', 'steam_synced_at', 'gog_synced_at']

export function createSupabaseStore(client: () => SupabaseClient): ServerStore {
  return {
    titles: {
      async idBySource(mediaType, source, sourceId) {
        const { data } = await client()
          .from('titles')
          .select('id')
          .eq('source', source)
          .eq('media_type', mediaType)
          .eq('source_id', sourceId)
          .maybeSingle()
        return data?.id ?? null
      },
    },
    items: {
      async raiseLastActivity(userId, titleId, iso) {
        await client()
          .from('user_items')
          .update({ last_activity_at: iso })
          .eq('user_id', userId)
          .eq('title_id', titleId)
          .or(`last_activity_at.is.null,last_activity_at.lt."${iso}"`)
      },
    },
    profiles: {
      async stampSynced(userId, column, nowIso, olderThanIso) {
        if (!SYNC_COLUMNS.includes(column)) throw new Error('unknown_column')
        await client()
          .from('profiles')
          .update({ [column]: nowIso })
          .eq('user_id', userId)
          .or(`${column}.is.null,${column}.lt."${olderThanIso}"`)
      },
      async read(userId, columns) {
        const { data } = await client().from('profiles').select(columns).eq('user_id', userId).maybeSingle()
        return (data as Record<string, unknown> | null) ?? null
      },
    },
    integrations: {
      async read(userId, columns) {
        const { data, error } = await client().from('user_integrations').select(columns.join(', ')).eq('user_id', userId).maybeSingle()
        if (error) throw error
        return (data as Record<string, unknown> | null) ?? null
      },
      async secrets(userId) {
        const { data, error } = await client().rpc('user_secrets_get', { p_user: userId })
        if (error) throw error
        return (data ?? {}) as Record<string, string>
      },
      async setSecret(userId, name, value) {
        const { error } = await client().rpc('user_secret_set', { p_user: userId, p_name: name, p_value: value })
        if (error) throw error
      },
      async upsert(userId, fields) {
        const { error } = await client()
          .from('user_integrations')
          .upsert({ user_id: userId, ...fields })
        if (error) throw error
      },
      async update(userId, fields) {
        const { error } = await client().from('user_integrations').update(fields).eq('user_id', userId)
        if (error) throw error
      },
    },
    appSecrets: {
      async list() {
        const { data, error } = await client().from('app_secrets').select('name, ciphertext, iv')
        if (error) throw error
        return data ?? []
      },
    },
    settings: {
      async get(key) {
        const { data, error } = await client().from('app_settings').select('value').eq('key', key).maybeSingle()
        if (error) throw error
        return data?.value ?? null
      },
      async set(key, value, by) {
        const { error } = await client().from('app_settings').upsert({ key, value, updated_at: new Date().toISOString(), updated_by: by })
        if (error) throw error
      },
    },
    accounts: {
      async create({ email, password, name }) {
        const { data, error } = await client().auth.admin.createUser({
          email,
          password,
          email_confirm: true,
          user_metadata: name ? { full_name: name } : {},
        })
        if (error || !data.user) throw error ?? new Error('create_user_failed')
        return data.user.id
      },
      async setProfile(userId, p) {
        // The sign-up trigger made the profile; this sets what it can't know.
        const { error } = await client()
          .from('profiles')
          .update({ role: p.role, must_change_password: p.mustChangePassword, ...(p.displayName ? { display_name: p.displayName } : {}) })
          .eq('user_id', userId)
        if (error) throw error
      },
      async remove(userId) {
        await client().auth.admin.deleteUser(userId)
      },
      async displayName(userId) {
        const { data } = await client().from('profiles').select('display_name').eq('user_id', userId).maybeSingle()
        return data?.display_name ?? null
      },
    },
    pushSubscriptions: {
      async forUser(userId) {
        const { data } = await client().from('push_subscriptions').select('id, endpoint, p256dh, auth').eq('user_id', userId)
        return data ?? []
      },
      async remove(id) {
        await client().from('push_subscriptions').delete().eq('id', id)
      },
      async markPushed(id, iso) {
        await client().from('push_subscriptions').update({ last_push_at: iso }).eq('id', id)
      },
    },
  }
}
