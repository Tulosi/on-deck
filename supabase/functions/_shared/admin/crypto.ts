// Encrypts saved service keys with the install key APP_SECRET (32 random bytes, base64), AES-256-GCM, using Web
// Crypto only, so the 1.0 self-hosted server (also Deno) uses this file as it is.

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
function unb64(text: string): Uint8Array<ArrayBuffer> {
  const raw = atob(text)
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

let cached: { raw: string; key: CryptoKey } | null = null

async function installKey(raw = Deno.env.get('APP_SECRET') ?? ''): Promise<CryptoKey> {
  if (cached?.raw === raw) return cached.key
  let bytes: Uint8Array<ArrayBuffer>
  try {
    bytes = unb64(raw)
  } catch {
    throw new Error('app_secret_invalid')
  }
  if (bytes.length !== 32) throw new Error(raw ? 'app_secret_invalid' : 'app_secret_missing')
  const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
  cached = { raw, key }
  return key
}

/** True when APP_SECRET is set and usable, so keys can be saved. */
export async function canEncrypt(): Promise<boolean> {
  try {
    await installKey()
    return true
  } catch {
    return false
  }
}

export async function encrypt(plain: string): Promise<{ ciphertext: string; iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const out = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await installKey(), new TextEncoder().encode(plain))
  return { ciphertext: b64(new Uint8Array(out)), iv: b64(iv) }
}

/** Throws if the install key is missing or isn't the one the value was saved with. */
export async function decrypt(ciphertext: string, iv: string): Promise<string> {
  const out = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await installKey(), unb64(ciphertext))
  return new TextDecoder().decode(out)
}
