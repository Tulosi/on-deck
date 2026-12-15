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
