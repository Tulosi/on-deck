// The user's integration settings (user_integrations), with its secrets kept in Supabase Vault: the Plex token,
// the Jellyfin / Emby token and the Jellyfin Seerr key (migration 20270106000000). Read and write through these,
// never the table directly, so a secret is never stored in a plain column. Server-side only.
import { admin, HttpError } from './http.ts'

// deno-lint-ignore no-explicit-any
type Json = any

const SECRETS = ['plex_token', 'jellyfin_token', 'jellyfin_seerr_key'] as const
const isSecret = (c: string) => (SECRETS as readonly string[]).includes(c)

/**
 * The named columns ("a, b, c"), secrets included, for this user. Null when there's no row and no secret.
 * Secrets that aren't set come back as null, like an empty column did.
 */
export async function readIntegration(userId: string, columns: string): Promise<Json | null> {
  const cols = columns
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean)
  const plain = cols.filter((c) => !isSecret(c))
  const wanted = cols.filter(isSecret)
  const db = admin()
  const [row, secrets] = await Promise.all([
    plain.length ? db.from('user_integrations').select(plain.join(', ')).eq('user_id', userId).maybeSingle() : null,
    wanted.length ? db.rpc('user_secrets_get', { p_user: userId }) : null,
  ])
  if (row?.error || secrets?.error) throw new HttpError(500, 'load_failed')
  const s = (secrets?.data ?? {}) as Record<string, string>
  const found = wanted.filter((k) => s[k])
  if (!row?.data && !found.length) return null
  return { ...((row?.data ?? {}) as Json), ...Object.fromEntries(wanted.map((k) => [k, s[k] ?? null])) }
}

/**
 * Saves these fields (`upsert` makes the row when there isn't one). Secret fields go to Vault; null removes one.
 */
export async function writeIntegration(userId: string, fields: Record<string, unknown>, mode: 'upsert' | 'update' = 'update') {
  const db = admin()
  const plain = Object.fromEntries(Object.entries(fields).filter(([k]) => !isSecret(k)))
  for (const [k, v] of Object.entries(fields)) {
    if (!isSecret(k)) continue
    const { error } = await db.rpc('user_secret_set', { p_user: userId, p_name: k, p_value: (v as string | null) ?? null })
    if (error) throw new HttpError(500, 'save_failed')
  }
  if (mode === 'upsert') {
    const { error } = await db.from('user_integrations').upsert({ user_id: userId, ...plain })
    if (error) throw new HttpError(500, 'save_failed')
  } else if (Object.keys(plain).length) {
    const { error } = await db.from('user_integrations').update(plain).eq('user_id', userId)
    if (error) throw new HttpError(500, 'save_failed')
  }
}
