import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createSupabaseData } from './supabaseDriver'

/**
 * A stand-in for the Supabase client that records every call chained on it and answers with `rows`. It pins down
 * exactly which Supabase calls each data-layer operation makes, so moving a query behind the layer can't change it.
 */
function fakeClient(rows: unknown[] = []) {
  const calls: string[] = []
  const chain = (): unknown =>
    new Proxy(() => undefined, {
      get(_t, prop: string) {
        if (prop === 'then') return (done: (v: unknown) => void) => done({ data: rows, error: null })
        return (...args: unknown[]) => {
          calls.push(`${prop}(${args.map((a) => JSON.stringify(a)).join(', ')})`)
          return chain()
        }
      },
    })
  return { db: { from: (table: string) => (calls.push(`from("${table}")`), chain()) } as unknown as SupabaseClient, calls }
}

describe('notifications (hosted driver)', () => {
  const COLUMNS = 'id, title_id, kind, message, created_at, read_at, cleared_at, payload'

  it('latest: newest first, limited, optionally only uncleared', async () => {
    const all = fakeClient([{ id: 'a' }])
    expect(await createSupabaseData(all.db).notifications.latest({ onlyUncleared: false, limit: 60 })).toEqual([{ id: 'a' }])
    expect(all.calls).toEqual(['from("notifications")', `select("${COLUMNS}")`, 'order("created_at", {"ascending":false})', 'limit(60)'])
    const inbox = fakeClient()
    await createSupabaseData(inbox.db).notifications.latest({ onlyUncleared: true, limit: 60 })
    expect(inbox.calls).toContain('is("cleared_at", null)')
  })

  it('markRead: unread ones only, narrowed to the ids when given', async () => {
    const some = fakeClient()
    await createSupabaseData(some.db).notifications.markRead(['x', 'y'])
    expect(some.calls[1]).toMatch(/^update\(\{"read_at":"/)
    expect(some.calls.slice(2)).toEqual(['is("read_at", null)', 'in("id", ["x","y"])'])
    const every = fakeClient()
    await createSupabaseData(every.db).notifications.markRead()
    expect(every.calls.slice(2)).toEqual(['is("read_at", null)'])
  })

  it('setCleared / restore: stamp or clear cleared_at', async () => {
    const hide = fakeClient()
    await createSupabaseData(hide.db).notifications.setCleared(['x'], true)
    expect(hide.calls[1]).toMatch(/^update\(\{"cleared_at":"\d{4}-/)
    const show = fakeClient()
    await createSupabaseData(show.db).notifications.setCleared(['x'], false)
    expect(show.calls[1]).toBe('update({"cleared_at":null})')
    const back = fakeClient()
    await createSupabaseData(back.db).notifications.restore('x', { markRead: true })
    expect(back.calls[1]).toMatch(/^update\(\{"cleared_at":null,"read_at":"/)
    expect(back.calls[2]).toBe('eq("id", "x")')
  })

  it('cleared: cleared ones plus read ones that faded, newest first', async () => {
    const f = fakeClient()
    await createSupabaseData(f.db).notifications.cleared({ fadedBefore: '2026-01-01T00:00:00.000Z', limit: 11 })
    expect(f.calls).toContain('or("cleared_at.not.is.null,read_at.lt.2026-01-01T00:00:00.000Z")')
    expect(f.calls.at(-1)).toBe('limit(11)')
  })
})

describe('profile (hosted driver)', () => {
  it('setTimezoneIfChanged: one update, only when different or unset', async () => {
    const f = fakeClient()
    await createSupabaseData(f.db).profile.setTimezoneIfChanged('u1', 'Europe/London')
    expect(f.calls).toEqual([
      'from("profiles")',
      'update({"timezone":"Europe/London"})',
      'eq("user_id", "u1")',
      'or("timezone.is.null,timezone.neq.\\"Europe/London\\"")',
    ])
  })
})

describe('shares (hosted driver)', () => {
  const COLUMNS = 'id, token, media_type, collection_id, view, expires_at, created_at'
  it('active: links not turned off, newest first', async () => {
    const f = fakeClient([{ id: 's1' }])
    expect(await createSupabaseData(f.db).shares.active()).toEqual([{ id: 's1' }])
    expect(f.calls).toEqual([
      'from("share_links")',
      `select("${COLUMNS}")`,
      'is("revoked_at", null)',
      'order("created_at", {"ascending":false})',
    ])
  })
  it('create / setExpiry / revoke', async () => {
    const make = fakeClient({ id: 's2' } as unknown as unknown[])
    await createSupabaseData(make.db).shares.create({ mediaType: 'game', collectionId: null, view: null })
    expect(make.calls.slice(0, 2)).toEqual(['from("share_links")', 'insert({"media_type":"game","collection_id":null,"view":null})'])
    expect(make.calls.at(-1)).toBe('single()')
    const expiry = fakeClient()
    await createSupabaseData(expiry.db).shares.setExpiry('s1', null)
    expect(expiry.calls).toEqual(['from("share_links")', 'update({"expires_at":null})', 'eq("id", "s1")'])
    const off = fakeClient()
    await createSupabaseData(off.db).shares.revoke('s1')
    expect(off.calls[1]).toMatch(/^update\(\{"revoked_at":"/)
  })
})

describe('collections (hosted driver)', () => {
  it('list: oldest first, each with its titles', async () => {
    const f = fakeClient([{ id: 'c1' }])
    expect(await createSupabaseData(f.db).collections.list()).toEqual([{ id: 'c1' }])
    expect(f.calls).toEqual([
      'from("collections")',
      'select("id, name, description, rules, created_at, collection_items(user_item_id, position, added_at)")',
      'order("created_at", {"ascending":true})',
    ])
  })
  it('titles: add (an existing one is left alone), remove, reposition', async () => {
    const add = fakeClient()
    await createSupabaseData(add.db).collections.addItem('c1', 'i1', 3)
    expect(add.calls).toEqual([
      'from("collection_items")',
      'upsert({"collection_id":"c1","user_item_id":"i1","position":3}, {"onConflict":"collection_id,user_item_id","ignoreDuplicates":true})',
    ])
    const rm = fakeClient()
    await createSupabaseData(rm.db).collections.removeItem('c1', 'i1')
    expect(rm.calls).toEqual(['from("collection_items")', 'delete()', 'eq("collection_id", "c1")', 'eq("user_item_id", "i1")'])
    const pos = fakeClient()
    await createSupabaseData(pos.db).collections.setPosition('c1', 'i1', 2)
    expect(pos.calls).toEqual([
      'from("collection_items")',
      'update({"position":2})',
      'eq("collection_id", "c1")',
      'eq("user_item_id", "i1")',
    ])
  })
  it('replaceItems: clears the collection, then inserts the new order', async () => {
    const f = fakeClient()
    await createSupabaseData(f.db).collections.replaceItems('c1', ['a', 'b'])
    expect(f.calls).toEqual([
      'from("collection_items")',
      'delete()',
      'eq("collection_id", "c1")',
      'from("collection_items")',
      'insert([{"collection_id":"c1","user_item_id":"a","position":0},{"collection_id":"c1","user_item_id":"b","position":1}])',
    ])
  })
  it('create / update / remove', async () => {
    const c = fakeClient({ id: 'c9' } as unknown as unknown[])
    expect(await createSupabaseData(c.db).collections.create({ name: 'N', description: null, rules: null })).toEqual({ id: 'c9' })
    expect(c.calls.slice(0, 3)).toEqual(['from("collections")', 'insert({"name":"N","description":null,"rules":null})', 'select("id")'])
    const u = fakeClient()
    await createSupabaseData(u.db).collections.update('c1', { rules: 'type=game' })
    expect(u.calls).toEqual(['from("collections")', 'update({"rules":"type=game"})', 'eq("id", "c1")'])
    const d = fakeClient()
    await createSupabaseData(d.db).collections.remove('c1')
    expect(d.calls).toEqual(['from("collections")', 'delete()', 'eq("id", "c1")'])
  })
})

describe('profile read/update (hosted driver)', () => {
  it('read: the named columns of one profile', async () => {
    const f = fakeClient({ role: 'admin' } as unknown as unknown[])
    expect(await createSupabaseData(f.db).profile.read('u1', 'role')).toEqual({ role: 'admin' })
    expect(f.calls).toEqual(['from("profiles")', 'select("role")', 'eq("user_id", "u1")', 'maybeSingle()'])
  })
  it('update: saves the columns on that profile', async () => {
    const f = fakeClient()
    await createSupabaseData(f.db).profile.update('u1', { onboarding: { done: true } })
    expect(f.calls).toEqual(['from("profiles")', 'update({"onboarding":{"done":true}})', 'eq("user_id", "u1")'])
  })
})

describe('history, push, items (hosted driver)', () => {
  it('history: newest first; add marks the entry manual; update and remove by id', async () => {
    const l = fakeClient([{ id: 'h1' }])
    expect(await createSupabaseData(l.db).history.list()).toEqual([{ id: 'h1' }])
    expect(l.calls).toEqual([
      'from("history_entries")',
      'select("id, item_id, kind, at, verdict, favourite, rated_at, note, detail, source")',
      'order("at", {"ascending":false})',
    ])
    const a = fakeClient()
    await createSupabaseData(a.db).history.add({ itemId: 'i1', kind: 'finished', at: 'T', verdict: null, favourite: false, note: null })
    expect(a.calls[1]).toBe(
      'insert({"item_id":"i1","kind":"finished","at":"T","verdict":null,"favourite":false,"note":null,"source":"manual"})',
    )
    const u = fakeClient()
    await createSupabaseData(u.db).history.update('h1', { note: 'x' })
    expect(u.calls).toEqual(['from("history_entries")', 'update({"note":"x"})', 'eq("id", "h1")'])
    const r = fakeClient()
    await createSupabaseData(r.db).history.remove('h1')
    expect(r.calls).toEqual(['from("history_entries")', 'delete()', 'eq("id", "h1")'])
  })
  it('push: list all columns newest first; remove by endpoint or id', async () => {
    const l = fakeClient([{ id: 'p1' }])
    expect(await createSupabaseData(l.db).push.list()).toEqual([{ id: 'p1' }])
    expect(l.calls).toEqual(['from("push_subscriptions")', 'select("*")', 'order("created_at", {"ascending":false})'])
    const e = fakeClient()
    await createSupabaseData(e.db).push.removeByEndpoint('https://x')
    expect(e.calls).toEqual(['from("push_subscriptions")', 'delete()', 'eq("endpoint", "https://x")'])
    const i = fakeClient()
    await createSupabaseData(i.db).push.removeById('p1')
    expect(i.calls).toEqual(['from("push_subscriptions")', 'delete()', 'eq("id", "p1")'])
  })
  it('items.removeByTitle: one title, this person only', async () => {
    const f = fakeClient()
    await createSupabaseData(f.db).items.removeByTitle('u1', 't1')
    expect(f.calls).toEqual(['from("user_items")', 'delete()', 'eq("title_id", "t1")', 'eq("user_id", "u1")'])
  })
})

describe('items, prices, imports, status, feed (hosted driver)', () => {
  it('items.update reads back only what the database stamps', async () => {
    const f = fakeClient({ updated_at: 'T' } as unknown as unknown[])
    expect(await createSupabaseData(f.db).items.update('i1', { notes: 'x' })).toEqual({ updated_at: 'T' })
    expect(f.calls).toEqual([
      'from("user_items")',
      'update({"notes":"x"})',
      'eq("id", "i1")',
      'select("updated_at, last_activity_at, started_at, completed_at, stalled_at")',
      'single()',
    ])
  })
  it('items: ensure leaves an existing title alone; archive and remove work on id lists', async () => {
    const e = fakeClient()
    await createSupabaseData(e.db).items.ensure('t1')
    expect(e.calls).toEqual(['from("user_items")', 'upsert({"title_id":"t1"}, {"onConflict":"user_id,title_id","ignoreDuplicates":true})'])
    const a = fakeClient()
    await createSupabaseData(a.db).items.setArchived(['a', 'b'], null)
    expect(a.calls).toEqual(['from("user_items")', 'update({"archived_at":null})', 'in("id", ["a","b"])'])
    const r = fakeClient()
    await createSupabaseData(r.db).items.remove(['a'])
    expect(r.calls).toEqual(['from("user_items")', 'delete()', 'in("id", ["a"])'])
  })
  it('items.addImported: starting status, existing titles left alone', async () => {
    const f = fakeClient()
    await createSupabaseData(f.db).items.addImported('u1', 't1', { progress: 'in_progress', owned: true, startedAt: 'T' })
    expect(f.calls[1]).toBe(
      'upsert({"user_id":"u1","title_id":"t1","progress":"in_progress","owned":true,"started_at":"T"}, {"onConflict":"user_id,title_id","ignoreDuplicates":true})',
    )
  })
  it('prices: one region, uppercased; one title in one region', async () => {
    const f = fakeClient([{ title_id: 'g' }])
    expect(await createSupabaseData(f.db).prices.forCountry('ca')).toEqual([{ title_id: 'g' }])
    expect(f.calls.slice(0, 4)).toEqual(['from("game_prices")', 'select("*")', 'eq("country_code", "CA")', 'order("title_id")'])
    const t = fakeClient()
    await createSupabaseData(t.db).prices.forTitle('g', 'us')
    expect(t.calls).toEqual(['from("game_prices")', 'select("*")', 'eq("title_id", "g")', 'eq("country_code", "US")', 'maybeSingle()'])
  })
  it('importSkips: skip in batches of 200, unskip by key', async () => {
    const f = fakeClient()
    await createSupabaseData(f.db).importSkips.skip(
      'u1',
      Array.from({ length: 250 }, (_, i) => `k${i}`),
    )
    expect(f.calls.filter((c) => c.startsWith('upsert(')).length).toBe(2)
    const u = fakeClient()
    await createSupabaseData(u.db).importSkips.unskip(['a'])
    expect(u.calls).toEqual(['from("import_skips")', 'delete()', 'in("key", ["a"])'])
  })
  it('calendar feed: read the token; replacing deletes the old link first', async () => {
    const t = fakeClient({ token: 'tok' } as unknown as unknown[])
    expect(await createSupabaseData(t.db).calendarFeed.token()).toBe('tok')
    const c = fakeClient({ token: 'new' } as unknown as unknown[])
    expect(await createSupabaseData(c.db).calendarFeed.create('u1', { replace: true })).toBe('new')
    expect(c.calls).toEqual([
      'from("calendar_feeds")',
      'delete()',
      'eq("user_id", "u1")',
      'from("calendar_feeds")',
      'insert({"user_id":"u1"})',
      'select("token")',
      'single()',
    ])
  })
  it('history.replaceForItem: clears the item, then inserts the rows for it', async () => {
    const f = fakeClient()
    await createSupabaseData(f.db).history.replaceForItem('i1', [{ kind: 'finished' }])
    expect(f.calls).toEqual([
      'from("history_entries")',
      'delete()',
      'eq("item_id", "i1")',
      'from("history_entries")',
      'insert([{"item_id":"i1","kind":"finished"}])',
    ])
  })
})
