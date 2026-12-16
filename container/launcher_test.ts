// The launcher's decisions (launcher.ts): which code runs, and putting things back when an update doesn't come up.
import { assert, assertEquals } from 'jsr:@std/assert@1'
import { choose, failPending } from './launcher.ts'
import { generateKeyPair, pack, signBytes } from './updateBundle.ts'
import { readState, storeDir, writeState, type UpdateState } from './updateState.ts'

const enc = (s: string) => new TextEncoder().encode(s) as Uint8Array<ArrayBuffer>
const files = () =>
  new Map([
    ['container/server.ts', enc('s')],
    ['container/launcher.ts', enc('l')],
    ['web/index.html', enc('h')],
  ])

async function store(dir: string, version: string, over: { minImage?: string; deno?: string; tamper?: boolean } = {}) {
  const { privateKey, publicKey } = await generateKeyPair()
  const { bundle, manifest } = await pack(files(), { version, minImage: over.minImage ?? '1.0.0', deno: over.deno ?? Deno.version.deno })
  const sig = await signBytes(manifest, privateKey)
  const d = storeDir(dir, version)
  await Deno.mkdir(d, { recursive: true })
  await Deno.writeFile(`${d}/manifest.json`, manifest)
  await Deno.writeTextFile(`${d}/manifest.sig`, sig)
  const stored = new Uint8Array(bundle)
  if (over.tamper) stored[stored.length - 9] ^= 1
  await Deno.writeFile(`${d}/bundle.gz`, stored)
  return publicKey
}
const state = (over: Partial<UpdateState>): UpdateState => ({ active: null, previous: null, pending: null, lastResult: null, ...over })
const withDir = async (f: (dir: string) => Promise<void>) => {
  const dir = await Deno.makeTempDir()
  try {
    await f(dir)
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
}

Deno.test('launcher: no bundle, or a development image, runs the image’s own code', () =>
  withDir(async (dir) => {
    assertEquals((await choose(dir, state({}), '1.0.0', 'k')).version, null)
    const key = await store(dir, '1.3.0')
    const dev = await choose(dir, state({ active: '1.3.0' }), 'dev', key)
    assertEquals([dev.version, !!dev.reason], [null, true])
  }),
)

Deno.test('launcher: a signed, newer bundle runs; an equal or older one does not (a newer image wins)', () =>
  withDir(async (dir) => {
    const key = await store(dir, '1.3.0')
    const ok = await choose(dir, state({ active: '1.3.0' }), '1.2.0', key)
    assertEquals(ok.version, '1.3.0')
    assert(ok.files?.has('container/server.ts'))
    for (const image of ['1.3.0', '1.4.0', '2.0.0']) {
      const c = await choose(dir, state({ active: '1.3.0' }), image, key)
      assertEquals([image, c.version], [image, null])
    }
  }),
)

Deno.test('launcher: a bundle with a wrong key, a changed file, another Deno or a too-new minimum is refused', () =>
  withDir(async (dir) => {
    const key = await store(dir, '1.3.0')
    const other = (await generateKeyPair()).publicKey
    assertEquals((await choose(dir, state({ active: '1.3.0' }), '1.2.0', other)).version, null)
    await Deno.remove(storeDir(dir, '1.3.0'), { recursive: true })
    const k2 = await store(dir, '1.3.0', { tamper: true })
    assertEquals((await choose(dir, state({ active: '1.3.0' }), '1.2.0', k2)).version, null)
    await Deno.remove(storeDir(dir, '1.3.0'), { recursive: true })
    const k3 = await store(dir, '1.3.0', { deno: '0.0.1' })
    assertEquals((await choose(dir, state({ active: '1.3.0' }), '1.2.0', k3)).version, null)
    await Deno.remove(storeDir(dir, '1.3.0'), { recursive: true })
    const k4 = await store(dir, '1.3.0', { minImage: '1.2.5' })
    assertEquals((await choose(dir, state({ active: '1.3.0' }), '1.2.0', k4)).version, null)
    assertEquals((await choose(dir, state({ active: '1.9.9' }), '1.2.0', key)).version, null)
  }),
)

Deno.test('launcher: a failed update restores the database backup and its write-ahead files are removed; a rollback does not', () =>
  withDir(async (dir) => {
    await Deno.writeTextFile(`${dir}/ondeck.sqlite`, 'new schema')
    await Deno.writeTextFile(`${dir}/ondeck.sqlite-wal`, 'stale')
    await Deno.writeTextFile(`${dir}/ondeck.sqlite-shm`, 'stale')
    await Deno.writeTextFile(`${dir}/pre.sqlite`, 'old schema')
    const s = state({ active: '1.3.0', pending: { version: '1.3.0', previous: '1.2.0', dbBackup: `${dir}/pre.sqlite` } })
    await writeState(dir, s)
    const after = await failPending(dir, s, 'It stopped.')
    assertEquals([after.active, after.pending, after.lastResult?.ok], ['1.2.0', null, false])
    assertEquals(await Deno.readTextFile(`${dir}/ondeck.sqlite`), 'old schema')
    assert(!(await Deno.stat(`${dir}/ondeck.sqlite-wal`).catch(() => null)))
    assertEquals((await readState(dir)).active, '1.2.0')
    // A rollback that doesn't come up leaves the database alone.
    await Deno.writeTextFile(`${dir}/ondeck.sqlite`, 'kept')
    const r = state({ active: '1.2.0', pending: { version: '1.2.0', previous: '1.3.0', dbBackup: null } })
    const back = await failPending(dir, r, 'Old code refused the database.')
    assertEquals(back.active, '1.3.0')
    assertEquals(await Deno.readTextFile(`${dir}/ondeck.sqlite`), 'kept')
    assert(back.lastResult?.message.includes('Stayed on the current version'))
  }),
)
