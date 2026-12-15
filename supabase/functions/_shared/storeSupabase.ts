// The hosted implementation of ServerStore: the Supabase calls the functions made before the store existed, moved
// here unchanged. `client` is the service-role client (it bypasses Row Level Security, as the functions always did).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import type { InviteRow, SealedInvite, ServerStore, SyncColumn } from './store.ts'

const SYNC_COLUMNS: SyncColumn[] = ['plex_synced_at', 'jellyfin_synced_at', 'steam_synced_at', 'gog_synced_at']

export function createSupabaseStore(client: () => SupabaseClient): ServerStore {
  return {
    titles: {
      async forDaily(ids) {
        const { data, error } = await client()
          .from('titles')
          .select('id, media_type, source, source_id, title, release_date, metadata, refreshed_at, release_seen')
          .in('id', ids)
        if (error) throw error
        return data ?? []
      },
      async setReleaseSeen(id, seen) {
        await client().from('titles').update({ release_seen: seen }).eq('id', id)
      },
      async setExternalIds(titleId, ids) {
        await client().from('titles').update({ external_ids: ids }).eq('id', titleId)
      },
      async forPricing(ids) {
        const { data } = await client().from('titles').select('id, media_type, external_ids, metadata').in('id', ids)
        return data ?? []
      },
      async save(row) {
        const { data, error } = await client().from('titles').upsert(row, { onConflict: 'media_type,source,source_id' }).select().single()
        if (error) throw error
        return data
      },
      async ratingsOf(mediaType, source, sourceId) {
        const { data } = await client()
          .from('titles')
          .select('ratings')
          .eq('media_type', mediaType)
          .eq('source', source)
          .eq('source_id', sourceId)
          .maybeSingle()
        return data?.ratings ?? null
      },
      async gameBySteamAppId(appId) {
        const { data } = await client()
          .from('titles')
          .select()
          .eq('media_type', 'game')
          .eq('source', 'igdb')
          .eq('external_ids->>steam_appid', appId)
          .limit(1)
          .maybeSingle()
        return data ?? null
      },
      async adoptAsIgdb(titleId, igdbId) {
        const { error } = await client().from('titles').update({ source: 'igdb', source_id: igdbId }).eq('id', titleId)
        if (error) console.error(error)
      },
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
      async syncRows(userId, store, titleIds) {
        let query = client()
          .from('user_items')
          .select(
            store === 'steam'
              ? 'id, owned, owned_locked, progress, progress_locked, started_at, steam_playtime_minutes, title:titles(id, media_type, external_ids)'
              : 'id, owned, owned_locked, progress, progress_locked, started_at, gog_playtime_minutes, gog_last_played, title:titles(id, media_type, source, source_id, external_ids)',
          )
          .eq('user_id', userId)
        if (titleIds?.length) query = query.in('title_id', titleIds)
        const { data, error } = await query
        if (error) throw error
        return (data ?? []) as unknown as Record<string, unknown>[]
      },
      async patch(userId, id, patch) {
        const { error } = await client().from('user_items').update(patch).eq('id', id).eq('user_id', userId)
        if (error) throw error
      },
      async titleRefs(userId) {
        const { data, error } = await client()
          .from('user_items')
          .select('title:titles(id, media_type, source, source_id)')
          .eq('user_id', userId)
        if (error) throw error
        return (data ?? []) as unknown as Record<string, unknown>[]
      },
      async titleDetails(userId) {
        const { data, error } = await client()
          .from('user_items')
          .select('title:titles(id, media_type, external_ids, metadata)')
          .eq('user_id', userId)
        if (error) throw error
        return (data ?? []) as unknown as Record<string, unknown>[]
      },
      async activeForDaily() {
        const { data, error } = await client()
          .from('user_items')
          .select('user_id, title_id, progress, owned, notify')
          .neq('progress', 'dropped')
          .is('archived_at', null) // archived: no alerts, no refreshes
        if (error) throw error
        return data ?? []
      },
      async plexCandidates(userId) {
        const { data } = await client()
          .from('user_items')
          .select(
            'id, progress, current_season, current_episode, season_overrides, episode_overrides, plex_sync, watch_source, plex_server, title:titles(title, media_type, source, source_id, metadata)',
          )
          .eq('user_id', userId)
          .neq('plex_sync', false)
          .is('archived_at', null)
          .in('progress', ['wanted', 'in_progress', 'caught_up'])
          .order('plex_checked_at', { ascending: true, nullsFirst: true })
          .limit(40)
        return (data ?? []) as unknown as Record<string, unknown>[]
      },
      async libraryTitles(userId) {
        const { data } = await client()
          .from('user_items')
          .select('title:titles(media_type, source, source_id, external_ids)')
          .eq('user_id', userId)
        return (data ?? []) as unknown as Record<string, unknown>[]
      },
      async forCalendar(userId) {
        const { data, error } = await client()
          .from('user_items')
          .select('progress, title:titles(id, title, media_type, release_date, metadata)')
          .eq('user_id', userId)
          .is('archived_at', null) // archived titles stay out of calendar feeds
        if (error) throw error
        return (data ?? []) as unknown as { progress: string; title: Record<string, unknown> | null }[]
      },
    },
    profiles: {
      async forDaily(userIds) {
        const { data } = await client()
          .from('profiles')
          .select('user_id, timezone, country_code, daily_checked_at, alert_settings')
          .in('user_id', userIds)
        return data ?? []
      },
      async role(userId) {
        const { data, error } = await client().from('profiles').select('role').eq('user_id', userId).maybeSingle()
        if (error) throw error
        return data?.role ?? null
      },
      async listAll() {
        const { data, error } = await client().from('profiles').select('user_id, display_name, role, must_change_password')
        if (error) throw error
        return data ?? []
      },
      async setRole(userId, role) {
        const { error } = await client().from('profiles').update({ role }).eq('user_id', userId)
        if (error) throw error
      },
      async stampSynced(userId, column, nowIso, olderThanIso) {
        if (!SYNC_COLUMNS.includes(column)) throw new Error('unknown_column')
        await client()
          .from('profiles')
          .update({ [column]: nowIso })
          .eq('user_id', userId)
          .or(`${column}.is.null,${column}.lt."${olderThanIso}"`)
      },
      async update(userId, patch) {
        const { error } = await client().from('profiles').update(patch).eq('user_id', userId)
        if (error) throw error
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
      async listPeople() {
        const out: { id: string; email: string | null; createdAt: string; lastSignInAt: string | null; disabled: boolean }[] = []
        for (let page = 1; page < 100; page++) {
          const { data, error } = await client().auth.admin.listUsers({ page, perPage: 1000 })
          if (error) throw error
          for (const u of data.users)
            out.push({
              id: u.id,
              email: u.email ?? null,
              createdAt: u.created_at,
              lastSignInAt: u.last_sign_in_at ?? null,
              disabled: !!u.banned_until && Date.parse(u.banned_until) > Date.now(),
            })
          if (data.users.length < 1000) break
        }
        return out
      },
      async person(id) {
        const { data, error } = await client().auth.admin.getUserById(id)
        if (error || !data.user) return null
        return { id: data.user.id, email: data.user.email ?? null }
      },
      async resetLink(email, redirectTo) {
        const { data, error } = await client().auth.admin.generateLink({ type: 'recovery', email, options: { redirectTo } })
        if (error) throw error
        return data.properties.action_link
      },
      async setDisabled(id, disabled) {
        const { error } = await client().auth.admin.updateUserById(id, { ban_duration: disabled ? '876000h' : 'none' })
        if (error) throw error
        if (disabled) {
          const { error: e2 } = await client().rpc('end_sessions', { target: id })
          if (e2) throw e2
        }
      },
      async delete(id) {
        const { error } = await client().auth.admin.deleteUser(id)
        if (error) throw error
      },
      async transferOwnership(from, to) {
        const { error } = await client().rpc('transfer_ownership', { from_user: from, to_user: to })
        if (error) throw error
      },
      async titleCounts() {
        const { data, error } = await client().rpc('people_title_counts')
        if (error) throw error
        return ((data ?? []) as { user_id: string; titles: number }[]).map((c) => ({ user_id: c.user_id, titles: Number(c.titles) }))
      },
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
    invites: {
      async byTokenHash(hash) {
        const { data, error } = await client()
          .from('invites')
          .select('id, email, name, note, role, created_by, expires_at, used_at, cancelled_at')
          .eq('token_hash', hash)
          .maybeSingle()
        if (error) throw error
        return (data as InviteRow | null) ?? null
      },
      async claim(id, nowIso) {
        const { data, error } = await client()
          .from('invites')
          .update({ used_at: nowIso })
          .eq('id', id)
          .is('used_at', null)
          .is('cancelled_at', null)
          .gt('expires_at', nowIso)
          .select('id')
        if (error) throw error
        return !!data?.length
      },
      async setUsedBy(id, userId) {
        await client().from('invites').update({ used_by: userId }).eq('id', id)
      },
      async release(id) {
        await client().from('invites').update({ used_at: null }).eq('id', id)
      },
      async listOpen() {
        const { data, error } = await client()
          .from('invites')
          .select('id, email, name, note, role, created_by, created_at, expires_at, used_at, cancelled_at')
          .is('used_at', null)
          .is('cancelled_at', null)
          .order('created_at', { ascending: false })
        if (error) throw error
        return (data ?? []) as InviteRow[]
      },
      async create(row) {
        const { data, error } = await client().from('invites').insert(row).select('id, expires_at').single()
        if (error) throw error
        return data
      },
      async sealed(id) {
        const { data, error } = await client()
          .from('invites')
          .select('token_cipher, token_iv, expires_at, used_at, cancelled_at')
          .eq('id', id)
          .maybeSingle()
        if (error) throw error
        return (data as SealedInvite | null) ?? null
      },
      async cancel(id, nowIso) {
        const { error } = await client().from('invites').update({ cancelled_at: nowIso }).eq('id', id).is('used_at', null)
        if (error) throw error
      },
    },
    services: {
      async savedKeys() {
        const { data, error } = await client().from('app_secrets').select('name, last4, saved_at')
        if (error) throw error
        return data ?? []
      },
      async saveKeys(rows) {
        const { error } = await client().from('app_secrets').upsert(rows)
        if (error) throw error
      },
      async removeKeys(names) {
        const { error } = await client().from('app_secrets').delete().in('name', names)
        if (error) throw error
      },
      async statuses() {
        const { data, error } = await client().from('app_service_status').select('service, state, message, checked_at, expires_at')
        if (error) throw error
        return data ?? []
      },
      async saveStatus(row) {
        const { error } = await client().from('app_service_status').upsert(row)
        if (error) throw error
      },
      async removeStatus(service) {
        await client().from('app_service_status').delete().eq('service', service)
      },
    },
    availability: {
      async availableFor(userId, titleIds) {
        const { data, error } = await client()
          .from('user_availability')
          .select(
            'title_id, plex_status, jellyfin_status, streaming, became_available_at, server_ready_at, server_ready_on, server_ready_requested',
          )
          .eq('user_id', userId)
          .eq('available', true)
          .in('title_id', titleIds)
        if (error) throw error
        return data ?? []
      },
      async existing(userId) {
        const { data } = await client()
          .from('user_availability')
          .select('title_id, available, checked_at, plex_status, jellyfin_status')
          .eq('user_id', userId)
        return data ?? []
      },
      async upsert(rows) {
        const { error } = await client().from('user_availability').upsert(rows, { onConflict: 'user_id,title_id' })
        if (error) throw error
      },
    },
    prices: {
      async forTitles(country, titleIds) {
        const { data, error } = await client().from('game_prices').select('*').eq('country_code', country).in('title_id', titleIds)
        if (error) throw error
        return data ?? []
      },
      async fetchedAt(country, titleIds) {
        const { data } = await client()
          .from('game_prices')
          .select('title_id, fetched_at')
          .eq('country_code', country)
          .in('title_id', titleIds)
        return data ?? []
      },
      async upsert(rows) {
        const { error } = await client().from('game_prices').upsert(rows, { onConflict: 'title_id,country_code' })
        if (error) throw error
      },
    },
    notifications: {
      async recentPriceAlerts(userId) {
        const { data, error } = await client()
          .from('notifications')
          .select('title_id, kind, payload, created_at')
          .eq('user_id', userId)
          .in('kind', ['price_low', 'price_deal'])
          .order('created_at', { ascending: false })
          .limit(500)
        if (error) throw error
        return data ?? []
      },
      async addNew(alerts) {
        const { data, error } = await client()
          .from('notifications')
          .upsert(alerts, { onConflict: 'user_id,dedup_key', ignoreDuplicates: true })
          .select('id, title_id, kind, message, read_at')
        if (error) throw error
        return data ?? []
      },
    },
    importSkips: {
      async keys(userId) {
        const { data } = await client().from('import_skips').select('key').eq('user_id', userId)
        return (data ?? []).map((r: { key: string }) => r.key)
      },
    },
    jobs: {
      async record(job, ok, summary) {
        await client().from('job_runs').insert({ job, ok, summary })
      },
    },
    calendarFeeds: {
      async userIdByToken(token) {
        const { data } = await client().from('calendar_feeds').select('user_id').eq('token', token).maybeSingle()
        return data?.user_id ?? null
      },
    },
    pushSubscriptions: {
      async byEndpoint(userId, endpoint) {
        const { data } = await client()
          .from('push_subscriptions')
          .select('id, ip, seen_at')
          .eq('user_id', userId)
          .eq('endpoint', endpoint)
          .maybeSingle()
        return data ?? null
      },
      async setSeen(id, patch) {
        await client().from('push_subscriptions').update(patch).eq('id', id)
      },
      async count(userId) {
        const { count } = await client().from('push_subscriptions').select('id', { count: 'exact', head: true }).eq('user_id', userId)
        return count ?? null
      },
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
