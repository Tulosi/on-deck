// Builds and signs the app bundle for a release (run by .github/workflows/release.yml after `npm run build:selfhost`):
//   deno run -A scripts/build-bundle.ts <version> <outDir>
// Reads the private key from the UPDATE_SIGNING_KEY environment variable; without it, says so and makes nothing (the
// release then has no "Update now", only the pull command). MIN_IMAGE (default 1.0.0) is the oldest image the bundle runs on.
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pack, signBytes } from '../container/updateBundle.ts'

const [version, outDir] = Deno.args
if (!version || !outDir) {
  console.error('Usage: build-bundle.ts <version> <outDir>')
  Deno.exit(2)
}
const key = Deno.env.get('UPDATE_SIGNING_KEY')?.trim()
if (!key) {
  console.log('::warning::UPDATE_SIGNING_KEY is not set, so this release has no signed update bundle.')
  Deno.exit(0)
}
// BUNDLE_ROOT is for testing a bundle made from a changed copy of the repository.
const root = Deno.env.get('BUNDLE_ROOT') ?? fileURLToPath(new URL('..', import.meta.url))
const skip = (p: string) => /(_test\.ts|\.spec\.ts|\.test\.ts|deno\.lock|Dockerfile|\.example\.yml)$/.test(p)

async function walk(dir: string, into: string, out: Map<string, Uint8Array<ArrayBuffer>>, depth = 0) {
  for await (const e of Deno.readDir(join(root, dir))) {
    const path = `${dir}/${e.name}`
    if (e.isDirectory) await walk(path, `${into}/${e.name}`, out, depth + 1)
    else if (e.isFile && !skip(path)) out.set(path, (await Deno.readFile(join(root, path))) as Uint8Array<ArrayBuffer>)
  }
}

const files = new Map<string, Uint8Array<ArrayBuffer>>()
await walk('container', 'container', files)
await walk('supabase/functions', 'supabase/functions', files)
files.set('src/lib/data/types.ts', (await Deno.readFile(join(root, 'src/lib/data/types.ts'))) as Uint8Array<ArrayBuffer>)
const web = new Map<string, Uint8Array<ArrayBuffer>>()
await walk('dist-selfhost', 'web', web)
for (const [path, bytes] of web) files.set(`web/${relative('dist-selfhost', path)}`, bytes)

// The Deno version the image has, read from the Dockerfile so the two can't drift apart.
const dockerfile = await Deno.readTextFile(join(root, 'container/Dockerfile'))
const deno = /FROM denoland\/deno:(\d+\.\d+\.\d+)/.exec(dockerfile)?.[1]
if (!deno) throw new Error('Couldn’t read the Deno version from container/Dockerfile')

const { bundle, manifest } = await pack(files, { version, minImage: Deno.env.get('MIN_IMAGE') ?? '1.0.0', deno })
const signature = await signBytes(manifest, key)
await Deno.mkdir(outDir, { recursive: true })
await Deno.writeFile(join(outDir, `ondeck-${version}.bundle.gz`), bundle)
await Deno.writeFile(join(outDir, `ondeck-${version}.manifest.json`), manifest)
await Deno.writeTextFile(join(outDir, `ondeck-${version}.manifest.sig`), signature)
console.log(`Bundle for ${version}: ${files.size} files, ${(bundle.length / 1e6).toFixed(1)} MB, Deno ${deno}`)
