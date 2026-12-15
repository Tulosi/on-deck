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
    expect(f.calls).toEqual(['from("profiles")', 'update({"timezone":"Europe/London"})', 'eq("user_id", "u1")', 'or("timezone.is.null,timezone.neq.\\"Europe/London\\"")'])
  })
})
