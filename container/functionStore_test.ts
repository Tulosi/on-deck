// The server-side store (supabase/functions/_shared/store.ts): the hosted implementation makes the same Supabase calls
// the functions used to make, and the shared modules behave the same on top of any implementation.
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1'
import { createSupabaseStore } from '../supabase/functions/_shared/storeSupabase.ts'
import { setStore, type ServerStore } from '../supabase/functions/_shared/store.ts'
import { saveActivity, stampSynced } from '../supabase/functions/_shared/activity.ts'
import { readIntegration, writeIntegration } from '../supabase/functions/_shared/integrations.ts'
import { createAccount, signupMode } from '../supabase/functions/_shared/people.ts'
import { pushToUser } from '../supabase/functions/_shared/push.ts'
import { HttpError } from '../supabase/functions/_shared/http.ts'
import { saveTitle } from '../supabase/functions/_shared/titles.ts'

/** A fake Supabase client that records each chained call and answers with `reply`. */
function fakeClient(reply: (calls: string[]) => unknown = () => ({ data: null, error: null })) {
  const log: string[][] = []
  const make = (calls: string[]): unknown =>
    new Proxy(() => {}, {
      get(_t, prop) {
        if (prop === 'then') {
          const r = reply(calls)
          return (res: (v: unknown) => void) => res(r)
        }
        return make([...calls, String(prop)])
      },
      apply(_t, _this, args) {
        const next = [...calls.slice(0, -1), `${calls.at(-1)}(${args.map((a) => JSON.stringify(a)).join(', ')})`]
        log.push(next)
        return make(next)
      },
    })
  return { client: make([]) as never, last: () => log.at(-1)!.join('.'), all: () => log.map((c) => c.join('.')) }
}

Deno.test('hosted store: the Supabase calls are the ones the functions made before', async () => {
  const f = fakeClient(() => ({ data: { id: 't1' }, error: null }))
  const s = createSupabaseStore(() => f.client)
  assertEquals(await s.titles.idBySource('tv', 'tmdb', '42'), 't1')
  assertEquals(f.last(), 'from("titles").select("id").eq("source", "tmdb").eq("media_type", "tv").eq("source_id", "42").maybeSingle()')
  await s.items.raiseLastActivity('u', 't1', '2026-12-01T00:00:00.000Z')
  assertEquals(
    f.last(),
    'from("user_items").update({"last_activity_at":"2026-12-01T00:00:00.000Z"}).eq("user_id", "u").eq("title_id", "t1").or("last_activity_at.is.null,last_activity_at.lt.\\"2026-12-01T00:00:00.000Z\\"")',
  )
  await s.profiles.stampSynced('u', 'plex_synced_at', 'N', 'O')
  assertEquals(
    f.last(),
    'from("profiles").update({"plex_synced_at":"N"}).eq("user_id", "u").or("plex_synced_at.is.null,plex_synced_at.lt.\\"O\\"")',
  )
  await assertRejects(() => s.profiles.stampSynced('u', 'role' as never, 'N', 'O'), Error, 'unknown_column')
  await s.integrations.setSecret('u', 'plex_token', null)
  assertEquals(f.last(), 'rpc("user_secret_set", {"p_user":"u","p_name":"plex_token","p_value":null})')
  await s.settings.set('signup', 'open', 'admin')
  assert(f.last().startsWith('from("app_settings").upsert({"key":"signup","value":"open","updated_at":'))
  await s.pushSubscriptions.markPushed('p1', 'T')
  assertEquals(f.last(), 'from("push_subscriptions").update({"last_push_at":"T"}).eq("id", "p1")')
  await s.accounts.create({ email: 'a@b.c', password: 'pw', name: 'Al' }).catch(() => {})
  assertEquals(f.last(), 'auth.admin.createUser({"email":"a@b.c","password":"pw","email_confirm":true,"user_metadata":{"full_name":"Al"}})')
})

Deno.test(
  'hosted store: a failed read throws where the function treated it as failed, and is ignored where it was best effort',
  async () => {
    const failing = createSupabaseStore(() => fakeClient(() => ({ data: null, error: new Error('boom') })).client)
    await assertRejects(() => failing.integrations.read('u', ['plex_username']), Error, 'boom')
    await assertRejects(() => failing.appSecrets.list(), Error, 'boom')
    assertEquals(await failing.pushSubscriptions.forUser('u'), [])
    assertEquals(await failing.titles.idBySource('tv', 'tmdb', '1'), null)
    await failing.items.raiseLastActivity('u', 't', 'x') // best effort: no throw
  },
)

/** A store whose pieces each record what they were asked, for testing the shared modules. */
function recordingStore(over: Partial<{ [K in keyof ServerStore]: Partial<ServerStore[K]> }> = {}) {
  const log: string[] = []
  const rec =
    (name: string, result: unknown = undefined) =>
    (...args: unknown[]) => {
      log.push(`${name}(${args.map((a) => JSON.stringify(a)).join(', ')})`)
      return Promise.resolve(result)
    }
  const s = {
    titles: { idBySource: rec('titles.idBySource', 't1'), ...over.titles },
    items: { raiseLastActivity: rec('items.raiseLastActivity'), ...over.items },
    profiles: { stampSynced: rec('profiles.stampSynced'), read: rec('profiles.read', { seerr_url: 'https://s' }), ...over.profiles },
    integrations: {
      read: rec('integrations.read', { plex_username: 'al' }),
      secrets: rec('integrations.secrets', { plex_token: 'tok' }),
      setSecret: rec('integrations.setSecret'),
      upsert: rec('integrations.upsert'),
      update: rec('integrations.update'),
      ...over.integrations,
    },
    appSecrets: { list: rec('appSecrets.list', []), ...over.appSecrets },
    settings: { get: rec('settings.get', 'open'), set: rec('settings.set'), ...over.settings },
    accounts: {
      create: rec('accounts.create', 'new-id'),
      setProfile: rec('accounts.setProfile'),
      remove: rec('accounts.remove'),
      displayName: rec('accounts.displayName', 'Al'),
      ...over.accounts,
    },
    pushSubscriptions: {
      forUser: rec('push.forUser', []),
      remove: rec('push.remove'),
      markPushed: rec('push.markPushed'),
      ...over.pushSubscriptions,
    },
  } as ServerStore
  setStore(s)
  return log
}

Deno.test('integrations: secrets go to the secret store, plain columns to the row; reads merge them', async () => {
  const log = recordingStore()
  await writeIntegration('u', { plex_token: 'T', plex_username: 'al', linked_at: 'L' }, 'upsert')
  assertEquals(log, ['integrations.setSecret("u", "plex_token", "T")', 'integrations.upsert("u", {"plex_username":"al","linked_at":"L"})'])
  log.length = 0
  await writeIntegration('u', { plex_token: null })
  assertEquals(log, ['integrations.setSecret("u", "plex_token", null)']) // nothing plain: no row update
  assertEquals(await readIntegration('u', 'plex_token, plex_username'), { plex_username: 'al', plex_token: 'tok' })
  recordingStore({ integrations: { read: () => Promise.resolve(null), secrets: () => Promise.resolve({}) } })
  assertEquals(await readIntegration('u', 'plex_token, plex_username'), null)
  recordingStore({ integrations: { read: () => Promise.reject(new Error('x')) } })
  const err = await assertRejects(() => readIntegration('u', 'plex_username'), HttpError)
  assertEquals(err.message, 'load_failed')
  recordingStore({ integrations: { upsert: () => Promise.reject(new Error('x')) } })
  assertEquals((await assertRejects(() => writeIntegration('u', { plex_username: 'a' }, 'upsert'), HttpError)).message, 'save_failed')
})

Deno.test("people: sign-up mode, account creation messages and the rollback when the profile can't be set", async () => {
  recordingStore()
  assertEquals(await signupMode(), 'open')
  recordingStore({ settings: { get: () => Promise.resolve('nonsense') } })
  assertEquals(await signupMode(), 'invite_only')
  const a = { email: 'a@b.c', password: 'password1', name: 'Al', role: 'member' as const }
  recordingStore({ accounts: { create: () => Promise.reject({ message: 'User already registered' }) } })
  assertEquals((await assertRejects(() => createAccount(a), HttpError)).message, 'There’s already an account with that email.')
  recordingStore({ accounts: { create: () => Promise.reject({ message: 'Password is too weak' }) } })
  assertEquals((await assertRejects(() => createAccount(a), HttpError)).message, 'That password isn’t allowed. Try a longer one.')
  const log = recordingStore({ accounts: { setProfile: () => Promise.reject(new Error('profile')) } })
  await assertRejects(() => createAccount(a), Error, 'profile')
  assertEquals(log, ['accounts.create({"email":"a@b.c","password":"password1","name":"Al"})', 'accounts.remove("new-id")'])
  const ok = recordingStore()
  assertEquals(await createAccount({ ...a, mustChange: true }), 'new-id')
  assertEquals(ok[1], 'accounts.setProfile("new-id", {"role":"member","mustChangePassword":true,"displayName":"Al"})')
})

Deno.test('activity and push: best effort, and dead devices are removed', async () => {
  const log = recordingStore()
  await saveActivity('u', 42, 'tv', 'ISO')
  await stampSynced('u', 'jellyfin')
  assertEquals(log[0], 'titles.idBySource("tv", "tmdb", "42")')
  assertEquals(log[1], 'items.raiseLastActivity("u", "t1", "ISO")')
  assert(log[2].startsWith('profiles.stampSynced("u", "jellyfin_synced_at"'))
  recordingStore({ titles: { idBySource: () => Promise.reject(new Error('down')) } })
  await saveActivity('u', 1, 'movie', 'ISO') // no throw
  // With no devices saved (or push not set up) nothing is sent.
  recordingStore()
  assertEquals(await pushToUser('u', [{ title: 'a', body: 'b' }]), { sent: 0, devices: 0 })
})

Deno.test('hosted store (admin, join, push, calendar, status): the Supabase calls are the ones the functions made before', async () => {
  const f = fakeClient(() => ({ data: { id: 'i1', user_id: 'u9' }, error: null, count: 3 }))
  const s = createSupabaseStore(() => f.client)
  const last = () => f.last()
  await s.invites.byTokenHash('H')
  assertEquals(
    last(),
    'from("invites").select("id, email, name, note, role, created_by, expires_at, used_at, cancelled_at").eq("token_hash", "H").maybeSingle()',
  )
  await s.invites.claim('i1', 'N')
  assertEquals(
    last(),
    'from("invites").update({"used_at":"N"}).eq("id", "i1").is("used_at", null).is("cancelled_at", null).gt("expires_at", "N").select("id")',
  )
  await s.invites.setUsedBy('i1', 'u')
  assertEquals(last(), 'from("invites").update({"used_by":"u"}).eq("id", "i1")')
  await s.invites.release('i1')
  assertEquals(last(), 'from("invites").update({"used_at":null}).eq("id", "i1")')
  await s.invites.cancel('i1', 'N')
  assertEquals(last(), 'from("invites").update({"cancelled_at":"N"}).eq("id", "i1").is("used_at", null)')
  await s.invites.create({ role: 'member' })
  assertEquals(last(), 'from("invites").insert({"role":"member"}).select("id, expires_at").single()')
  await s.services.saveKeys([{ name: 'K' }])
  assertEquals(last(), 'from("app_secrets").upsert([{"name":"K"}])')
  await s.services.removeKeys(['A', 'B'])
  assertEquals(last(), 'from("app_secrets").delete().in("name", ["A","B"])')
  await s.services.removeStatus('tmdb')
  assertEquals(last(), 'from("app_service_status").delete().eq("service", "tmdb")')
  assertEquals(await s.calendarFeeds.userIdByToken('T'), 'u9')
  assertEquals(last(), 'from("calendar_feeds").select("user_id").eq("token", "T").maybeSingle()')
  await s.items.forCalendar('u9')
  assertEquals(
    last(),
    'from("user_items").select("progress, title:titles(id, title, media_type, release_date, metadata)").eq("user_id", "u9").is("archived_at", null)',
  )
  assertEquals(await s.pushSubscriptions.count('u9'), 3)
  assertEquals(last(), 'from("push_subscriptions").select("id", {"count":"exact","head":true}).eq("user_id", "u9")')
  await s.pushSubscriptions.byEndpoint('u9', 'E')
  assertEquals(last(), 'from("push_subscriptions").select("id, ip, seen_at").eq("user_id", "u9").eq("endpoint", "E").maybeSingle()')
  await s.pushSubscriptions.setSeen('p1', { ip: '1.2.3.4' })
  assertEquals(last(), 'from("push_subscriptions").update({"ip":"1.2.3.4"}).eq("id", "p1")')
  await s.profiles.setRole('u', 'admin')
  assertEquals(last(), 'from("profiles").update({"role":"admin"}).eq("user_id", "u")')
  await s.accounts.setDisabled('u', true)
  assertEquals(f.all().slice(-2), ['auth.admin.updateUserById("u", {"ban_duration":"876000h"})', 'rpc("end_sessions", {"target":"u"})'])
  await s.accounts.setDisabled('u', false)
  assertEquals(last(), 'auth.admin.updateUserById("u", {"ban_duration":"none"})')
  await s.accounts.transferOwnership('a', 'b')
  assertEquals(last(), 'rpc("transfer_ownership", {"from_user":"a","to_user":"b"})')
})

Deno.test('hosted store: people are listed with their disabled state, and failures throw where the function threw', async () => {
  const future = new Date(Date.now() + 86_400_000).toISOString()
  const past = new Date(Date.now() - 86_400_000).toISOString()
  const f = fakeClient(() => ({
    data: {
      users: [
        { id: 'a', email: 'a@x', created_at: 'C', last_sign_in_at: null, banned_until: future },
        { id: 'b', created_at: 'C', banned_until: past },
      ],
    },
    error: null,
  }))
  const people = await createSupabaseStore(() => f.client).accounts.listPeople()
  assertEquals(
    people.map((p) => [p.id, p.email, p.disabled]),
    [
      ['a', 'a@x', true],
      ['b', null, false],
    ],
  )
  const bad = createSupabaseStore(() => fakeClient(() => ({ data: null, error: new Error('boom') })).client)
  await assertRejects(() => bad.invites.listOpen(), Error, 'boom')
  await assertRejects(() => bad.accounts.delete('u'), Error, 'boom')
  await assertRejects(() => bad.profiles.role('u'), Error, 'boom')
  assertEquals(await bad.accounts.person('u'), null)
  assertEquals(await bad.pushSubscriptions.count('u'), null)
  await bad.services.removeStatus('x') // best effort
})

Deno.test('titles: the hosted calls for saving and looking up, and a failed save is answered as title_save_failed', async () => {
  const f = fakeClient(() => ({ data: { id: 't', ratings: { tmdb: 8 } }, error: null }))
  const s = createSupabaseStore(() => f.client)
  assertEquals(await s.titles.save({ source_id: '1' }), { id: 't', ratings: { tmdb: 8 } })
  assertEquals(f.last(), 'from("titles").upsert({"source_id":"1"}, {"onConflict":"media_type,source,source_id"}).select().single()')
  assertEquals(await s.titles.ratingsOf('movie', 'tmdb', '5'), { tmdb: 8 })
  assertEquals(
    f.last(),
    'from("titles").select("ratings").eq("media_type", "movie").eq("source", "tmdb").eq("source_id", "5").maybeSingle()',
  )
  await s.titles.gameBySteamAppId('620')
  assertEquals(
    f.last(),
    'from("titles").select().eq("media_type", "game").eq("source", "igdb").eq("external_ids->>steam_appid", "620").limit(1).maybeSingle()',
  )
  await s.titles.adoptAsIgdb('t', '99')
  assertEquals(f.last(), 'from("titles").update({"source":"igdb","source_id":"99"}).eq("id", "t")')

  recordingStore({ titles: { save: () => Promise.reject(new Error('db')) } })
  const err = await assertRejects(() => saveTitle({}), HttpError)
  assertEquals([err.message, err.status], ['title_save_failed', 500])
  recordingStore({ titles: { save: (r: unknown) => Promise.resolve({ saved: r }) } })
  assertEquals(await saveTitle({ a: 1 }), { saved: { a: 1 } })
})

Deno.test('hosted store (steam, gog, availability, prices): the Supabase calls are the ones the functions made before', async () => {
  const f = fakeClient(() => ({ data: [], error: null }))
  const s = createSupabaseStore(() => f.client)
  await s.items.syncRows('u', 'steam')
  assertEquals(
    f.last(),
    'from("user_items").select("id, owned, owned_locked, progress, progress_locked, started_at, steam_playtime_minutes, title:titles(id, media_type, external_ids)").eq("user_id", "u")',
  )
  await s.items.syncRows('u', 'gog', ['a', 'b'])
  assertEquals(
    f.last(),
    'from("user_items").select("id, owned, owned_locked, progress, progress_locked, started_at, gog_playtime_minutes, gog_last_played, title:titles(id, media_type, source, source_id, external_ids)").eq("user_id", "u").in("title_id", ["a","b"])',
  )
  await s.items.patch('u', 'i1', { owned: true })
  assertEquals(f.last(), 'from("user_items").update({"owned":true}).eq("id", "i1").eq("user_id", "u")')
  await s.items.titleRefs('u')
  assertEquals(f.last(), 'from("user_items").select("title:titles(id, media_type, source, source_id)").eq("user_id", "u")')
  await s.items.titleDetails('u')
  assertEquals(f.last(), 'from("user_items").select("title:titles(id, media_type, external_ids, metadata)").eq("user_id", "u")')
  await s.profiles.update('u', { steam_id: null })
  assertEquals(f.last(), 'from("profiles").update({"steam_id":null}).eq("user_id", "u")')
  await s.titles.setExternalIds('t', { gog_id: '1' })
  assertEquals(f.last(), 'from("titles").update({"external_ids":{"gog_id":"1"}}).eq("id", "t")')
  await s.titles.forPricing(['a'])
  assertEquals(f.last(), 'from("titles").select("id, media_type, external_ids, metadata").in("id", ["a"])')
  await s.availability.existing('u')
  assertEquals(
    f.last(),
    'from("user_availability").select("title_id, available, checked_at, plex_status, jellyfin_status").eq("user_id", "u")',
  )
  await s.availability.upsert([{ title_id: 't' }])
  assertEquals(f.last(), 'from("user_availability").upsert([{"title_id":"t"}], {"onConflict":"user_id,title_id"})')
  await s.prices.fetchedAt('US', ['a'])
  assertEquals(f.last(), 'from("game_prices").select("title_id, fetched_at").eq("country_code", "US").in("title_id", ["a"])')
  await s.prices.upsert([{ title_id: 't' }])
  assertEquals(f.last(), 'from("game_prices").upsert([{"title_id":"t"}], {"onConflict":"title_id,country_code"})')

  const bad = createSupabaseStore(() => fakeClient(() => ({ data: null, error: new Error('boom') })).client)
  await assertRejects(() => bad.items.syncRows('u', 'steam'), Error, 'boom')
  await assertRejects(() => bad.items.patch('u', 'i', {}), Error, 'boom')
  await assertRejects(() => bad.profiles.update('u', {}), Error, 'boom')
  await assertRejects(() => bad.availability.upsert([]), Error, 'boom')
  await assertRejects(() => bad.prices.upsert([]), Error, 'boom')
  assertEquals(await bad.availability.existing('u'), []) // an unreadable list is an empty one, as before
  assertEquals(await bad.prices.fetchedAt('US', []), [])
})

Deno.test('hosted store (daily, importer): the Supabase calls are the ones the functions made before', async () => {
  const f = fakeClient(() => ({ data: [{ key: 'k1' }], error: null }))
  const s = createSupabaseStore(() => f.client)
  await s.items.activeForDaily()
  assertEquals(
    f.last(),
    'from("user_items").select("user_id, title_id, progress, owned, notify").neq("progress", "dropped").is("archived_at", null)',
  )
  await s.items.plexCandidates('u')
  assert(
    f
      .last()
      .endsWith(
        '.eq("user_id", "u").neq("plex_sync", false).is("archived_at", null).in("progress", ["wanted","in_progress","caught_up"]).order("plex_checked_at", {"ascending":true,"nullsFirst":true}).limit(40)',
      ),
  )
  await s.items.libraryTitles('u')
  assertEquals(f.last(), 'from("user_items").select("title:titles(media_type, source, source_id, external_ids)").eq("user_id", "u")')
  await s.titles.forDaily(['a'])
  assertEquals(
    f.last(),
    'from("titles").select("id, media_type, source, source_id, title, release_date, metadata, refreshed_at, release_seen").in("id", ["a"])',
  )
  await s.titles.setReleaseSeen('t', { a: 1 })
  assertEquals(f.last(), 'from("titles").update({"release_seen":{"a":1}}).eq("id", "t")')
  await s.profiles.forDaily(['u'])
  assertEquals(
    f.last(),
    'from("profiles").select("user_id, timezone, country_code, daily_checked_at, alert_settings").in("user_id", ["u"])',
  )
  await s.availability.availableFor('u', ['t'])
  assertEquals(
    f.last(),
    'from("user_availability").select("title_id, plex_status, jellyfin_status, streaming, became_available_at, server_ready_at, server_ready_on, server_ready_requested").eq("user_id", "u").eq("available", true).in("title_id", ["t"])',
  )
  await s.prices.forTitles('US', ['t'])
  assertEquals(f.last(), 'from("game_prices").select("*").eq("country_code", "US").in("title_id", ["t"])')
  await s.notifications.recentPriceAlerts('u')
  assertEquals(
    f.last(),
    'from("notifications").select("title_id, kind, payload, created_at").eq("user_id", "u").in("kind", ["price_low","price_deal"]).order("created_at", {"ascending":false}).limit(500)',
  )
  await s.notifications.addNew([{ dedup_key: 'd' }])
  assertEquals(
    f.last(),
    'from("notifications").upsert([{"dedup_key":"d"}], {"onConflict":"user_id,dedup_key","ignoreDuplicates":true}).select("id, title_id, kind, message, read_at")',
  )
  assertEquals(await s.importSkips.keys('u'), ['k1'])
  assertEquals(f.last(), 'from("import_skips").select("key").eq("user_id", "u")')
  await s.jobs.record('daily', true, { n: 1 })
  assertEquals(f.last(), 'from("job_runs").insert({"job":"daily","ok":true,"summary":{"n":1}})')

  const bad = createSupabaseStore(() => fakeClient(() => ({ data: null, error: new Error('boom') })).client)
  await assertRejects(() => bad.items.activeForDaily(), Error, 'boom')
  await assertRejects(() => bad.titles.forDaily(['a']), Error, 'boom')
  await assertRejects(() => bad.notifications.addNew([]), Error, 'boom')
  await assertRejects(() => bad.prices.forTitles('US', []), Error, 'boom')
  await assertRejects(() => bad.availability.availableFor('u', []), Error, 'boom')
  assertEquals(await bad.items.plexCandidates('u'), []) // best effort, as before
  assertEquals(await bad.profiles.forDaily([]), [])
  assertEquals(await bad.importSkips.keys('u'), [])
})
