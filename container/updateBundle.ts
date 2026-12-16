// The signed app bundle behind Admin's "Update now" (docs/ADMIN-BUILD-PLAN.md → At 1.0). A release carries three files:
//   ondeck-<version>.manifest.json   what the bundle is: version, the oldest image it runs on, its Deno version, size and SHA-256
//   ondeck-<version>.manifest.sig    an Ed25519 signature of that exact manifest file (base64)
//   ondeck-<version>.bundle.gz       the app itself: a gzipped JSON list of files
// The signing key stays in the repository's Actions secrets; the matching public key is in the image
// (container/update-key.pub). Plain Web Crypto, so the same code builds, signs, verifies and unpacks.
import { dirname, join, normalize } from 'node:path'

export interface Manifest {
  version: string
  /** The oldest image (ONDECK_IMAGE_VERSION) this bundle runs on. */
  minImage: string
  /** The Deno version the image must have: a bundle never changes the runtime. */
  deno: string
  sha256: string
  size: number
  built: string
}

/** Where a bundle's files may go. Anything else in an archive is refused. */
const ALLOWED = [
  /^container\/[^/]+$/,
  /^container\/(data|db|db\/migrations)\/[^/]+$/,
  /^supabase\/functions\/.+/,
  /^src\/lib\/data\/types\.ts$/,
  /^web\/.+/,
]
export const MAX_FILES = 5000
export const MAX_TOTAL_BYTES = 150 * 1024 * 1024

const enc = new TextEncoder()
function b64(bytes: Uint8Array): string {
  // In slices: spreading a whole file into one call overflows the stack.
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}
function unb64(text: string): Uint8Array<ArrayBuffer> {
  const raw = atob(text.trim())
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function gzip(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())
}

/** Gunzips, refusing to inflate past `max` bytes (a small file that unpacks huge). */
async function gunzip(bytes: Uint8Array<ArrayBuffer>, max: number): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const parts: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > max) {
      await reader.cancel()
      throw new Error('bundle_too_large')
    }
    parts.push(value)
  }
  const out = new Uint8Array(new ArrayBuffer(total))
  let at = 0
  for (const p of parts) (out.set(p, at), (at += p.length))
  return out
}

// ── Keys ─────────────────────────────────────────────────────────────────────

/** A new signing pair: the private key (PKCS#8, base64) for the Actions secret, the public key (raw, base64) for the image. */
export async function generateKeyPair(): Promise<{ privateKey: string; publicKey: string }> {
  const pair = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair
  return {
    privateKey: b64(new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))),
    publicKey: b64(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
  }
}

export async function signBytes(bytes: Uint8Array<ArrayBuffer>, privateKeyB64: string): Promise<string> {
  const key = await crypto.subtle.importKey('pkcs8', unb64(privateKeyB64), 'Ed25519', false, ['sign'])
  return b64(new Uint8Array(await crypto.subtle.sign('Ed25519', key, bytes)))
}

export async function verifyBytes(bytes: Uint8Array<ArrayBuffer>, signatureB64: string, publicKeyB64: string): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey('raw', unb64(publicKeyB64), 'Ed25519', false, ['verify'])
    return await crypto.subtle.verify('Ed25519', key, unb64(signatureB64), bytes)
  } catch {
    return false
  }
}

// ── Building (the release workflow) ──────────────────────────────────────────

/** Packs files (path → contents) into the bundle archive and its manifest. */
export async function pack(
  files: Map<string, Uint8Array<ArrayBuffer>>,
  info: { version: string; minImage: string; deno: string },
): Promise<{ bundle: Uint8Array<ArrayBuffer>; manifest: Uint8Array<ArrayBuffer> }> {
  const list = [...files.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, bytes]) => ({ path, b64: b64(bytes) }))
  const bundle = await gzip(enc.encode(JSON.stringify({ files: list })))
  const manifest: Manifest = { ...info, sha256: await sha256Hex(bundle), size: bundle.length, built: new Date().toISOString() }
  return { bundle, manifest: enc.encode(JSON.stringify(manifest, null, 2)) }
}

// ── Checking and unpacking (the server and the launcher) ─────────────────────

export function parseManifest(bytes: Uint8Array): Manifest | null {
  try {
    const m = JSON.parse(new TextDecoder().decode(bytes))
    const ok =
      typeof m.version === 'string' &&
      typeof m.minImage === 'string' &&
      typeof m.deno === 'string' &&
      /^[0-9a-f]{64}$/.test(m.sha256) &&
      Number.isInteger(m.size) &&
      m.size > 0
    return ok ? (m as Manifest) : null
  } catch {
    return null
  }
}

/**
 * Is this manifest signed by the key, and does the bundle match it? Returns the manifest, or throws a plain reason.
 * Always checked, never trusted from a flag on disk: the server process can write anywhere in its data folder.
 */
export async function verify(
  manifestBytes: Uint8Array<ArrayBuffer>,
  signatureB64: string,
  bundle: Uint8Array<ArrayBuffer>,
  publicKeyB64: string,
): Promise<Manifest> {
  if (!publicKeyB64 || publicKeyB64.trim() === 'unset') throw new Error('This image has no update key, so it can’t take signed updates.')
  if (!(await verifyBytes(manifestBytes, signatureB64, publicKeyB64)))
    throw new Error('The update’s signature isn’t valid, so it was refused.')
  const manifest = parseManifest(manifestBytes)
  if (!manifest) throw new Error('The update’s manifest is unreadable.')
  if (bundle.length !== manifest.size || (await sha256Hex(bundle)) !== manifest.sha256)
    throw new Error('The update file doesn’t match its signature.')
  return manifest
}

export function safePath(path: unknown): string | null {
  if (typeof path !== 'string' || !path || path.length > 300 || path.includes('\0') || path.includes('\\')) return null
  if (path.startsWith('/') || normalize(path) !== path || path.split('/').some((p) => p === '..' || p === '' || p === '.')) return null
  return ALLOWED.some((re) => re.test(path)) ? path : null
}

/** Reads a verified bundle into memory: path → contents. Refuses odd paths, too many files, or too much data. */
export async function unpack(bundle: Uint8Array<ArrayBuffer>): Promise<Map<string, Uint8Array<ArrayBuffer>>> {
  const json = JSON.parse(new TextDecoder().decode(await gunzip(bundle, MAX_TOTAL_BYTES * 2)))
  if (!json || !Array.isArray(json.files) || json.files.length > MAX_FILES) throw new Error('The update has an odd shape.')
  const out = new Map<string, Uint8Array<ArrayBuffer>>()
  let total = 0
  for (const f of json.files) {
    const path = safePath(f?.path)
    if (!path || typeof f.b64 !== 'string' || out.has(path))
      throw new Error(`The update holds a file it shouldn't (${String(f?.path).slice(0, 60)}).`)
    const bytes = unb64(f.b64)
    total += bytes.length
    if (total > MAX_TOTAL_BYTES) throw new Error('The update is too large.')
    out.set(path, bytes)
  }
  for (const needed of ['container/server.ts', 'container/launcher.ts']) if (!out.has(needed)) throw new Error('The update is incomplete.')
  return out
}

/** Writes the files into a fresh folder (any old one is removed first). */
export async function writeTree(files: Map<string, Uint8Array<ArrayBuffer>>, dest: string) {
  await Deno.remove(dest, { recursive: true }).catch(() => undefined)
  for (const [path, bytes] of files) {
    const target = join(dest, path)
    await Deno.mkdir(dirname(target), { recursive: true })
    await Deno.writeFile(target, bytes)
  }
}
