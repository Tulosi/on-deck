// Admin → Users: accounts, invites and who can join. index.ts checks the caller's permission for each action; the
// per-person checks (whose account, which role) are here. No one's library leaves the database: only a count.
import { HttpError } from '../_shared/http.ts'
import { store } from '../_shared/store.ts'
import { canActOn, canGiveRole, can, isRole, type Role } from '../_shared/admin/roles.ts'
import { canEncrypt, decrypt, encrypt } from '../_shared/admin/crypto.ts'
import {
  cleanEmail,
  cleanText,
  hashToken,
  inviteExpiry,
  inviteState,
  isSignupMode,
  NAME_MAX,
  newToken,
  passwordProblem,
} from '../_shared/admin/invites.ts'
import { createAccount, setSignupMode, signupMode } from '../_shared/people.ts'

// deno-lint-ignore no-explicit-any
type Json = Record<string, any>

export interface Actor {
  id: string
  role: Role
}

/** What the caller may do to one person, so the app shows only those actions. */
function actionsFor(actor: Actor, target: { id: string; role: Role; disabled: boolean }) {
  if (target.id === actor.id || !canActOn(actor.role, target.role)) return []
  const out: string[] = []
  if (can(actor.role, 'people.reset')) out.push('reset')
  if (can(actor.role, 'people.disable')) out.push(target.disabled ? 'enable' : 'disable')
  if (can(actor.role, 'people.roles')) out.push('role')
  if (can(actor.role, 'people.remove')) out.push('remove')
  if (actor.role === 'owner' && target.role === 'admin') out.push('ownership')
  return out
}

const givable = (actor: Role): Role[] => (['admin', 'people_manager', 'member'] as Role[]).filter((r) => canGiveRole(actor, r))

export async function list(actor: Actor) {
  const [users, profiles, counts, invites, mode] = await Promise.all([
    store().accounts.listPeople(),
    store().profiles.listAll(),
    store().accounts.titleCounts(),
    store().invites.listOpen(),
    signupMode(),
  ])
  const profile = new Map(profiles.map((p) => [p.user_id, p]))
  const titles = new Map(counts.map((c) => [c.user_id, c.titles]))

  const people = users
    .map((u) => {
      const p = profile.get(u.id)
      const role: Role = isRole(p?.role) ? p.role : 'member'
      const disabled = u.disabled
      return {
        id: u.id,
        name: p?.display_name ?? null,
        email: u.email,
        role,
        joinedAt: u.createdAt,
        lastSignInAt: u.lastSignInAt,
        disabled,
        mustChangePassword: !!p?.must_change_password,
        titles: titles.get(u.id) ?? 0,
        you: u.id === actor.id,
        actions: actionsFor(actor, { id: u.id, role, disabled }),
      }
    })
    .sort((a, b) => Number(b.you) - Number(a.you) || Date.parse(a.joinedAt) - Date.parse(b.joinedAt))

  const names = new Map(people.map((p) => [p.id, p.name ?? p.email]))
  return {
    signup: mode,
    canChangeSignup: can(actor.role, 'signup'),
    canInvite: can(actor.role, 'people.invite'),
    canCopyLinks: await canEncrypt(),
    inviteRoles: can(actor.role, 'people.invite') ? (['member', ...givable(actor.role).filter((r) => r !== 'member')] as Role[]) : [],
    givableRoles: givable(actor.role),
    people,
    invites: invites.map((i) => ({
      id: i.id,
      email: i.email,
      name: i.name,
      note: i.note,
      role: i.role,
      createdAt: i.created_at,
      expiresAt: i.expires_at,
      expired: inviteState(i) === 'expired',
      by: (i.created_by ? names.get(i.created_by) : undefined) ?? null,
    })),
  }
}

/** The person acted on, checked against what the caller may do. */
async function target(actor: Actor, id: unknown) {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(400, 'unknown_person')
  if (id === actor.id) throw new HttpError(403, 'Use Settings for your own account.')
  const [user, p] = await Promise.all([store().accounts.person(id), store().profiles.read(id, 'role, display_name')])
  if (!user) throw new HttpError(404, 'That account no longer exists.')
  const role: Role = isRole(p?.role) ? p.role : 'member'
  if (!canActOn(actor.role, role)) throw new HttpError(403, 'not_allowed')
  return { user, role, name: (p?.display_name as string | null) ?? null }
}

/** A role the caller may hand out in an invite or a new account (Member is always allowed). */
function roleToGive(actor: Actor, raw: unknown): Role {
  const role: Role = raw === undefined || raw === null ? 'member' : isRole(raw) ? raw : 'member'
  if (role !== 'member' && !canGiveRole(actor.role, role)) throw new HttpError(403, 'not_allowed')
  return role
}

/** An invite is just a link: one account, a Member, for 7 days. Roles are changed afterwards from the person's row. */
export async function invite(actor: Actor) {
  if (!(await canEncrypt())) throw new HttpError(500, 'app_secret_missing')
  const token = newToken()
  const sealed = await encrypt(token)
  const data = await store().invites.create({
    token_hash: await hashToken(token),
    token_cipher: sealed.ciphertext,
    token_iv: sealed.iv,
    role: 'member',
    created_by: actor.id,
    expires_at: inviteExpiry(),
  })
  return { id: data.id, token, expiresAt: data.expires_at }
}

export async function inviteLink(id: unknown) {
  if (typeof id !== 'string') throw new HttpError(400, 'unknown_invite')
  const data = await store().invites.sealed(id)
  if (!data || inviteState(data) !== 'pending') throw new HttpError(404, 'That invite isn’t open any more. Make a new one.')
  return { token: await decrypt(data.token_cipher, data.token_iv) }
}

export async function cancelInvite(id: unknown) {
  if (typeof id !== 'string') throw new HttpError(400, 'unknown_invite')
  await store().invites.cancel(id, new Date().toISOString())
  return { cancelled: true }
}

export async function add(actor: Actor, body: Json) {
  const email = cleanEmail(body.email)
  if (!email) throw new HttpError(400, 'That email doesn’t look right.')
  const name = cleanText(body.name, NAME_MAX)
  if (name === false) throw new HttpError(400, `Keep the name under ${NAME_MAX} characters.`)
  const problem = await passwordProblem(body.password)
  if (problem) throw new HttpError(400, problem)
  const role = roleToGive(actor, body.role)
  const id = await createAccount({ email, password: body.password, name, role, mustChange: true })
  return { id }
}

export async function resetLink(actor: Actor, body: Json) {
  const t = await target(actor, body.id)
  if (!t.user.email) throw new HttpError(400, 'That account has no email.')
  const redirectTo = typeof body.redirectTo === 'string' ? body.redirectTo : undefined
  return { link: await store().accounts.resetLink(t.user.email, redirectTo) }
}

export async function setDisabled(actor: Actor, body: Json, disabled: boolean) {
  const t = await target(actor, body.id)
  await store().accounts.setDisabled(t.user.id, disabled)
  return { disabled }
}

export async function remove(actor: Actor, body: Json) {
  const t = await target(actor, body.id)
  if (cleanEmail(body.confirmEmail) !== (t.user.email ?? '').toLowerCase()) throw new HttpError(400, 'Type their email exactly to confirm.')
  await store().accounts.delete(t.user.id)
  return { removed: true }
}

export async function setRole(actor: Actor, body: Json) {
  const t = await target(actor, body.id)
  if (!isRole(body.role) || !canGiveRole(actor.role, body.role)) throw new HttpError(403, 'not_allowed')
  await store().profiles.setRole(t.user.id, body.role)
  return { role: body.role }
}

export async function transferOwnership(actor: Actor, body: Json) {
  if (actor.role !== 'owner') throw new HttpError(403, 'not_allowed')
  const t = await target(actor, body.id)
  if (t.role !== 'admin') throw new HttpError(400, 'Only an Admin can become the Owner. Make them an Admin first.')
  await store().accounts.transferOwnership(actor.id, t.user.id)
  return { owner: t.user.id }
}

export async function setSignup(actor: Actor, body: Json) {
  if (!isSignupMode(body.mode)) throw new HttpError(400, 'unknown_mode')
  await setSignupMode(body.mode, actor.id)
  return { signup: body.mode }
}
