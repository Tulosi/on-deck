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
