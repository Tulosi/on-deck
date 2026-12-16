// Makes the signing key pair for "Update now" bundles. Run once, by you:
//   deno run --allow-read --allow-write scripts/make-update-key.ts [private-key-file]
// The PUBLIC key goes into container/update-key.pub (commit it: it ships in the image and decides what the server trusts).
// The PRIVATE key is written to a file (default ./ondeck-update-signing.key, owner-only) and never printed. Put it in the
// repository's Actions secrets, then keep a copy somewhere safe (a password manager) and delete the file:
//   gh secret set UPDATE_SIGNING_KEY < ondeck-update-signing.key
// Anyone with the private key can make an update that every server will install, so treat it like a password. If it
// leaks or is lost, make a new pair, commit the new public key, and release a new image (servers trust the key in
// their image, so they need that image once).
import { generateKeyPair } from '../container/updateBundle.ts'

const out = Deno.args[0] ?? 'ondeck-update-signing.key'
const publicFile = new URL('../container/update-key.pub', import.meta.url)
const current = (await Deno.readTextFile(publicFile).catch(() => 'unset')).trim()
if (current !== 'unset' && !Deno.args.includes('--force')) {
  console.error('container/update-key.pub already holds a key. Replacing it means every installed server needs a new image once.')
  console.error('Run again with --force if that is what you want.')
  Deno.exit(1)
}
if (
  await Deno.stat(out).then(
    () => true,
    () => false,
  )
) {
  console.error(`${out} already exists; not overwriting it.`)
  Deno.exit(1)
}
const { privateKey, publicKey } = await generateKeyPair()
await Deno.writeTextFile(out, privateKey + '\n', { mode: 0o600 })
await Deno.writeTextFile(publicFile, publicKey)
console.log(`Public key written to container/update-key.pub (commit it).`)
console.log(`Private key written to ${out}. Next:`)
console.log(`  gh secret set UPDATE_SIGNING_KEY < ${out}`)
console.log(`  then keep a copy in your password manager and delete ${out}`)
