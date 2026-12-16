// The signed bundle (updateBundle.ts): packing, the signature, tampering, and what an archive may contain.
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1'
import { generateKeyPair, MAX_FILES, pack, safePath, sha256Hex, signBytes, unpack, verify, writeTree } from './updateBundle.ts'

const enc = new TextEncoder()
const file = (s: string) => enc.encode(s) as Uint8Array<ArrayBuffer>
const tree = () =>
  new Map([
    ['container/server.ts', file('server')],
    ['container/launcher.ts', file('launcher')],
    ['supabase/functions/daily/index.ts', file('daily')],
    ['web/index.html', file('<html>')],
  ])
const info = { version: '1.3.0', minImage: '1.0.0', deno: '2.9.8' }

Deno.test('bundle: packs, signs, verifies and unpacks to the same files', async () => {
  const { privateKey, publicKey } = await generateKeyPair()
  const { bundle, manifest } = await pack(tree(), info)
  const sig = await signBytes(manifest, privateKey)
  const m = await verify(manifest, sig, bundle, publicKey)
  assertEquals([m.version, m.minImage, m.deno, m.size], ['1.3.0', '1.0.0', '2.9.8', bundle.length])
  const files = await unpack(bundle)
  assertEquals([...files.keys()].sort(), [...tree().keys()].sort())
  assertEquals(new TextDecoder().decode(files.get('container/server.ts')), 'server')
})

Deno.test('bundle: a wrong key, a changed manifest, a changed bundle and a missing key are all refused', async () => {
  const a = await generateKeyPair()
  const b = await generateKeyPair()
  const { bundle, manifest } = await pack(tree(), info)
  const sig = await signBytes(manifest, a.privateKey)
  await verify(manifest, sig, bundle, a.publicKey)
  await assertRejects(() => verify(manifest, sig, bundle, b.publicKey), Error, 'signature')
  const edited = file(new TextDecoder().decode(manifest).replace('1.3.0', '9.9.9'))
  await assertRejects(() => verify(edited, sig, bundle, a.publicKey), Error, 'signature')
  const tampered = new Uint8Array(bundle)
  tampered[tampered.length - 9] ^= 0xff
  await assertRejects(() => verify(manifest, sig, tampered, a.publicKey), Error, 'doesn’t match')
  await assertRejects(() => verify(manifest, sig, bundle, 'unset'), Error, 'no update key')
  await assertRejects(() => verify(manifest, 'not-base64!!', bundle, a.publicKey), Error)
})

Deno.test('bundle: a file of several megabytes packs and unpacks (base64 must not overflow the stack)', async () => {
  const big = tree()
  const bytes = new Uint8Array(new ArrayBuffer(3_000_000))
  for (let i = 0; i < bytes.length; i += 997) bytes[i] = i % 251
  big.set('web/big.bin', bytes)
  const files = await unpack((await pack(big, info)).bundle)
  assertEquals(files.get('web/big.bin')?.length, 3_000_000)
  assertEquals(files.get('web/big.bin')?.[997 * 5], (997 * 5) % 251)
})

Deno.test('bundle: only expected paths are accepted', () => {
  for (const ok of [
    'container/server.ts',
    'container/db/migrations/0003_x.sql',
    'supabase/functions/a/b.ts',
    'web/assets/a.js',
    'src/lib/data/types.ts',
  ])
    assertEquals(safePath(ok), ok)
  for (const bad of [
    '../etc/passwd',
    '/etc/passwd',
    'container/../x',
    'container//x',
    'container/./x',
    'app/x',
    'container\\x',
    'data/ondeck.sqlite',
    'web/',
    '',
    'a\0b',
  ])
    assertEquals(safePath(bad), null, bad)
})

Deno.test('bundle: an archive with a bad path, a duplicate, too many files, or no server is refused', async () => {
  const bad = tree()
  bad.set('../escape', file('x'))
  await assertRejects(async () => unpack((await pack(bad, info)).bundle), Error, 'shouldn')
  const incomplete = tree()
  incomplete.delete('container/launcher.ts')
  await assertRejects(async () => unpack((await pack(incomplete, info)).bundle), Error, 'incomplete')
  const many = tree()
  for (let i = 0; i <= MAX_FILES; i++) many.set(`web/f${i}`, file('x'))
  await assertRejects(async () => unpack((await pack(many, info)).bundle), Error, 'odd shape')
})

Deno.test('bundle: written into a fresh folder, replacing what was there', async () => {
  const dir = await Deno.makeTempDir()
  try {
    await Deno.mkdir(`${dir}/run`, { recursive: true })
    await Deno.writeTextFile(`${dir}/run/stale.txt`, 'old')
    await writeTree(tree(), `${dir}/run`)
    assertEquals(await Deno.readTextFile(`${dir}/run/container/server.ts`), 'server')
    assert(!(await Deno.stat(`${dir}/run/stale.txt`).catch(() => null)))
    assertEquals((await sha256Hex(file('abc'))).slice(0, 8), 'ba7816bf')
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})
