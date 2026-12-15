// The install's own secrets, made on first start and kept in the data volume (secrets.json, owner-only).
// They are also put in the environment, where the Edge Function handlers already look for them. A value set in
// the environment by the admin wins over the saved one.

export interface Secrets {
  APP_SECRET: string
  JOB_SECRET: string
  VAPID_PRIVATE_JWK: string
  VAPID_PUBLIC_KEY: string
}

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const b64url = (bytes: Uint8Array) => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n))

async function generate(): Promise<Secrets> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  return {
    // 32 random bytes, base64: encrypts the keys the admin saves (supabase/functions/_shared/admin/crypto.ts).
    APP_SECRET: b64(random(32)),
    // The scheduled jobs prove themselves to the functions with this (at least 32 characters).
    JOB_SECRET: hex(random(32)),
    // Web Push (VAPID): the private key as a JWK, the public key as the raw point in base64url.
    VAPID_PRIVATE_JWK: JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey)),
    VAPID_PUBLIC_KEY: b64url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
  }
}

/** Reads `<dir>/secrets.json`, making it first if it isn't there, and puts the values in the environment. */
export async function loadSecrets(dir: string): Promise<Secrets & { created: boolean }> {
  const path = `${dir}/secrets.json`
  let secrets: Secrets | null = null
  try {
    secrets = JSON.parse(await Deno.readTextFile(path)) as Secrets
  } catch (err) {
    if (!(err instanceof Deno.errors.NotFound)) throw err
  }
  const created = !secrets
  if (!secrets) {
    secrets = await generate()
    // Written beside the final name and moved into place, so a crash can't leave half a file.
    const temp = `${path}.${crypto.randomUUID()}.tmp`
    await Deno.writeTextFile(temp, JSON.stringify(secrets, null, 2) + '\n', { mode: 0o600 })
    await Deno.rename(temp, path)
  }
  for (const [name, value] of Object.entries(secrets)) if (!Deno.env.get(name)) Deno.env.set(name, value)
  return { ...secrets, created }
}
