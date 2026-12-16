// The "is there a newer On Deck?" check (supabase/functions/_shared/updates.ts).
import { assert, assertEquals } from 'jsr:@std/assert@1'
import { checkNow, describe, fetchLatest, isNewer, parseRelease, readState, setEnabled } from '../supabase/functions/_shared/updates.ts'
import { setStore, type ServerStore } from '../supabase/functions/_shared/store.ts'

function fakeSettings() {
  const saved = new Map<string, unknown>()
  setStore({
    settings: {
      get: (k: string) => Promise.resolve(saved.get(k) ?? null),
      set: (k: string, v: unknown) => (saved.set(k, v), Promise.resolve()),
    },
  } as unknown as ServerStore)
}
const release = (over: Record<string, unknown> = {}) => ({
  tag_name: 'v1.3.0',
  name: 'On Deck 1.3.0',
  body: 'New things',
  html_url: 'https://github.com/Tulosi/on-deck/releases/tag/v1.3.0',
  published_at: '2026-12-20T10:00:00Z',
  ...over,
})
const answer = (body: unknown, status = 200) =>
  (() => Promise.resolve(new Response(JSON.stringify(body), { status }))) as unknown as typeof fetch

Deno.test('updates: versions compare by number, and a pre-release is older than its release', () => {
  assert(isNewer('1.3.0', '1.2.9'))
  assert(isNewer('1.10.0', '1.9.0'))
  assert(isNewer('v2.0.0', '1.99.99'))
  assert(!isNewer('1.3.0', '1.3.0'))
  assert(!isNewer('1.2.0', '1.3.0'))
  assert(isNewer('1.3.0', '1.3.0-rc1'))
  assert(!isNewer('1.3.0-rc1', '1.3.0'))
  assert(!isNewer('banana', '1.0.0'))
})

Deno.test('updates: a release is read for its version, notes and image-only mark; drafts and pre-releases are ignored', () => {
  const r = parseRelease(release({ body: 'Needs a newer base. [image-only]' }))!
  assertEquals([r.version, r.imageOnly, r.name], ['1.3.0', true, 'On Deck 1.3.0'])
  assertEquals(parseRelease(release({ prerelease: true })), null)
  assertEquals(parseRelease(release({ draft: true })), null)
  assertEquals(parseRelease(release({ tag_name: 'nightly' })), null)
  assertEquals(parseRelease(release({ html_url: 'javascript:alert(1)' }))!.url, '')
  assertEquals(parseRelease(release({ body: 'x'.repeat(9000) }))!.notes.length, 4001)
})

Deno.test('updates: GitHub answers are told in plain words', async () => {
  assertEquals((await fetchLatest(answer(release())))?.version, '1.3.0')
  assertEquals(await fetchLatest(answer({}, 404)), null)
  const odd = await fetchLatest(answer({ nonsense: true })).catch((e) => e as Error)
  assert(odd instanceof Error && odd.message.includes('understands'))
  for (const [status, text] of [
    [403, 'limiting'],
    [500, '500'],
  ] as const) {
    const err = await fetchLatest(answer({}, status)).catch((e) => e as Error)
    assert(err instanceof Error && err.message.includes(text))
  }
  const down = await fetchLatest((() => Promise.reject(new Error('dns'))) as unknown as typeof fetch).catch((e) => e as Error)
  assert(down instanceof Error && down.message.includes('reach GitHub'))
})

Deno.test('updates: the answer is kept, a failed check keeps the last good answer, and it can be turned off', async () => {
  fakeSettings()
  Deno.env.set('FUNCTIONS_BASE_URL', 'http://127.0.0.1:8080/functions/v1')
  Deno.env.set('ONDECK_VERSION', '1.2.0')
  assertEquals((await readState()).enabled, true)
  const ok = await checkNow(null, answer(release()))
  assertEquals([ok.latest?.version, ok.error], ['1.3.0', null])
  const d = await describe()
  assertEquals([d.available, d.current, d.pull], [true, '1.2.0', 'docker pull ghcr.io/tulosi/on-deck:1.3.0'])
  const failed = await checkNow(null, answer({}, 500))
  assertEquals(failed.latest?.version, '1.3.0')
  assert(failed.error?.includes('500'))
  assertEquals((await setEnabled(false, 'u1')).enabled, false)
  assertEquals((await readState()).latest?.version, '1.3.0')
  Deno.env.set('ONDECK_VERSION', '1.3.0')
  assertEquals((await describe()).available, false)
  Deno.env.set('ONDECK_VERSION', 'dev')
  assertEquals((await describe()).current, null)
  assertEquals((await describe()).available, false)
  Deno.env.delete('FUNCTIONS_BASE_URL')
  assertEquals((await describe()).supported, false)
  Deno.env.delete('ONDECK_VERSION')
})
