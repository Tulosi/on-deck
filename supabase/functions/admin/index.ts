// The Admin area's server side (docs/ADMIN-BUILD-PLAN.md). Every action checks the caller's role here; the app only
// hides what a role can't use. Caller must be signed in; the scheduled job can't call it. Keys never leave the server:
// the app only ever sees their last four characters.
//   { action: 'me' } → { role, permissions }
//   { action: 'services.list' } → { canSave, services: [...] }
//   { action: 'services.test', service } → { state, message }
//   { action: 'services.save', service, values: { KEY_NAME: value } } → { saved, state, message }
//   { action: 'services.clear', service } → { cleared }
//   { action: 'updates.get' | 'updates.check' | 'updates.set' | 'updates.apply' | 'updates.rollback', enabled } → is a newer On Deck out (self-hosted only)
//   People (see people.ts): people.list, people.invite, people.inviteLink, people.cancelInvite, people.add,
//   people.resetLink, people.disable, people.enable, people.remove, people.setRole, people.transferOwnership,
//   signup.set
import { HttpError, isJob, json, requireUser, serve } from '../_shared/http.ts'
import { store } from '../_shared/store.ts'
import { can, isRole, permissionsOf, type Permission, type Role } from '../_shared/admin/roles.ts'
import { canEncrypt, encrypt } from '../_shared/admin/crypto.ts'
import { checkService, formatProblem, saveable, serviceById, SERVICES, type ServiceDef } from '../_shared/admin/services.ts'
import { forgetKeys, keyOrNull, keySource, type KeyName } from '../_shared/keys.ts'
import * as people from './people.ts'
import * as updates from '../_shared/updates.ts'

// deno-lint-ignore no-explicit-any
type Json = Record<string, any>

async function roleOf(userId: string): Promise<Role> {
  const role = await store().profiles.role(userId)
  return isRole(role) ? role : 'member'
}

function need(role: Role, permission: Permission) {
  if (!can(role, permission)) throw new HttpError(403, 'not_allowed')
}

function serviceOf(body: Json | null): ServiceDef {
  const def = serviceById(body?.service)
  if (!def) throw new HttpError(400, 'unknown_service')
  return def
}

async function saveStatus(service: string, r: { state: string; message: string; expiresAt?: string | null }) {
  await store().services.saveStatus({
    service,
    state: r.state,
    message: r.message,
    checked_at: new Date().toISOString(),
    expires_at: r.expiresAt ?? null,
  })
}

async function list() {
  const [secrets, statuses] = await Promise.all([store().services.savedKeys(), store().services.statuses()])
  const services = await Promise.all(
    SERVICES.map(async (def) => {
      const sources = await Promise.all(def.fields.map((f) => keySource(f.name)))
      const saved = def.fields.map((f) => secrets.find((s) => s.name === f.name)).filter(Boolean)
      const source = sources.every((s) => s === 'none')
        ? 'none'
        : sources.some((s) => s === 'saved')
          ? 'saved'
          : def.need === 'built_in'
            ? 'built_in'
            : 'server'
      const status = statuses.find((s) => s.service === def.id) ?? null
      // The last field is the secret one where there are two (Twitch's Client Secret).
      const shown = saved[saved.length - 1]
      // "Built in" means the server itself holds a key (hosted does for TMDB). A server without one, such as a fresh
      // self-hosted install, needs it set up like any other.
      const builtInKey = def.fields.every((f) => !!Deno.env.get(f.name))
      return {
        ...def,
        need: def.need === 'built_in' && !builtInKey ? ('needed' as const) : def.need,
        fields: def.fields.map(({ name, label, placeholder }) => ({ name, label, placeholder })),
        source,
        last4: shown?.last4 ?? null,
        savedAt: shown?.saved_at ?? null,
        status: status && {
          state: status.state,
          message: status.message,
          checkedAt: status.checked_at,
          expiresAt: status.expires_at,
        },
      }
    }),
  )
  return { canSave: await canEncrypt(), services }
}

async function test(def: ServiceDef) {
  forgetKeys()
  const values: Partial<Record<KeyName, string>> = {}
  for (const f of def.fields) {
    const v = await keyOrNull(f.name)
    if (!v) return { state: 'off', message: 'Not set up.' }
    values[f.name] = v
  }
  const r = await checkService(def.id, values)
  await saveStatus(def.id, r)
  return r
}

async function save(def: ServiceDef, raw: unknown, userId: string) {
  if (!(await canEncrypt())) throw new HttpError(500, 'app_secret_missing')
  const given = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const values: Partial<Record<KeyName, string>> = {}
  for (const f of def.fields) {
    const v = typeof given[f.name] === 'string' ? (given[f.name] as string).trim() : ''
    if (!v) return { saved: false, state: 'refused', message: `Paste the ${f.label}.` }
    if (v.length > 4000) return { saved: false, state: 'refused', message: `That ${f.label} is far too long. Check what was pasted.` }
    values[f.name] = f.name === 'HARDCOVER_TOKEN' ? v.replace(/^Bearer\s+/i, '') : v
  }
  const problem = formatProblem(def.id, values)
  if (problem) return { saved: false, state: 'refused', message: problem }
  const r = await checkService(def.id, values)
  if (!saveable(r.state)) return { saved: false, ...r }
  const rows = await Promise.all(
    def.fields.map(async (f) => ({
      name: f.name,
      ...(await encrypt(values[f.name]!)),
      last4: values[f.name]!.slice(-4),
      saved_at: new Date().toISOString(),
      saved_by: userId,
    })),
  )
  await store().services.saveKeys(rows)
  await saveStatus(def.id, r)
  forgetKeys()
  return { saved: true, ...r }
}

async function clear(def: ServiceDef) {
  await store().services.removeKeys(def.fields.map((f) => f.name))
  await store().services.removeStatus(def.id)
  forgetKeys()
  return { cleared: true }
}

serve(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed')
  if (isJob(req)) throw new HttpError(403, 'not_allowed')
  const user = await requireUser(req)
  const body = (await req.json().catch(() => null)) as Json | null
  const role = await roleOf(user.id)

  switch (body?.action) {
    case 'me':
      return json({ role, permissions: permissionsOf(role) })
    case 'services.list':
      need(role, 'services')
      return json(await list())
    case 'services.test':
      need(role, 'services')
      return json(await test(serviceOf(body)))
    case 'services.save':
      need(role, 'services')
      return json(await save(serviceOf(body), body?.values, user.id))
    case 'services.clear':
      need(role, 'services')
      return json(await clear(serviceOf(body)))
  }

  switch (body?.action) {
    case 'updates.get':
      need(role, 'updates')
      return json(await updates.describe())
    case 'updates.check':
      need(role, 'updates')
      if (!updates.supported()) throw new HttpError(400, 'not_supported')
      await updates.checkNow(user.id)
      return json(await updates.describe())
    case 'updates.apply':
    case 'updates.rollback': {
      need(role, 'updates')
      const u = updates.getUpdater()
      if (!u || !updates.supported()) throw new HttpError(400, 'not_supported')
      if (body.action === 'updates.rollback') return json(await u.rollback())
      const latest = (await updates.readState()).latest
      if (!latest) throw new HttpError(400, 'Check for updates first.')
      return json(await u.apply(latest))
    }
    case 'updates.set':
      need(role, 'updates')
      if (!updates.supported()) throw new HttpError(400, 'not_supported')
      await updates.setEnabled(body.enabled !== false, user.id)
      return json(await updates.describe())
  }

  const actor = { id: user.id, role }
  const b = body ?? {}
  switch (body?.action) {
    case 'people.list':
      need(role, 'people.view')
      return json(await people.list(actor))
    case 'people.invite':
      need(role, 'people.invite')
      return json(await people.invite(actor))
    case 'people.inviteLink':
      need(role, 'people.invite')
      return json(await people.inviteLink(b.id))
    case 'people.cancelInvite':
      need(role, 'people.invite')
      return json(await people.cancelInvite(b.id))
    case 'people.add':
      need(role, 'people.invite')
      return json(await people.add(actor, b))
    case 'people.resetLink':
      need(role, 'people.reset')
      return json(await people.resetLink(actor, b))
    case 'people.disable':
    case 'people.enable':
      need(role, 'people.disable')
      return json(await people.setDisabled(actor, b, body.action === 'people.disable'))
    case 'people.remove':
      need(role, 'people.remove')
      return json(await people.remove(actor, b))
    case 'people.setRole':
      need(role, 'people.roles')
      return json(await people.setRole(actor, b))
    case 'people.transferOwnership':
      need(role, 'ownership')
      return json(await people.transferOwnership(actor, b))
    case 'signup.set':
      need(role, 'signup')
      return json(await people.setSignup(actor, b))
    default:
      throw new HttpError(400, 'unknown_action')
  }
})
