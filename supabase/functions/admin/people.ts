// Admin → People: accounts, invites and who can join. index.ts checks the caller's permission for each action; the
// per-person checks (whose account, which role) are here. No one's library leaves the database: only a count.
import { admin, HttpError, type requireUser } from '../_shared/http.ts'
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
  NOTE_MAX,
  passwordProblem,
} from '../_shared/admin/invites.ts'
import { createAccount, setSignupMode, signupMode } from '../_shared/people.ts'

type User = Awaited<ReturnType<typeof requireUser>>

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

async function allUsers(): Promise<User[]> {
  const users: User[] = []
  for (let page = 1; page < 100; page++) {
    const { data, error } = await admin().auth.admin.listUsers({ page, perPage: 1000 })
    if (error) throw error
    users.push(...data.users)
    if (data.users.length < 1000) break
  }
  return users
}

const isDisabled = (u: User) => !!u.banned_until && Date.parse(u.banned_until) > Date.now()

export async function list(actor: Actor) {
  const [users, profiles, counts, invites, mode] = await Promise.all([
    allUsers(),
    admin().from('profiles').select('user_id, display_name, role, must_change_password'),
    admin().rpc('people_title_counts'),
    admin()
      .from('invites')
      .select('id, email, name, note, role, created_by, created_at, expires_at, used_at, cancelled_at')
      .is('used_at', null)
      .is('cancelled_at', null)
      .order('created_at', { ascending: false }),
    signupMode(),
  ])
  for (const r of [profiles, counts, invites]) if (r.error) throw r.error
  const profile = new Map((profiles.data ?? []).map((p) => [p.user_id, p]))
  const titles = new Map(((counts.data ?? []) as { user_id: string; titles: number }[]).map((c) => [c.user_id, Number(c.titles)]))

  const people = users
    .map((u) => {
      const p = profile.get(u.id)
      const role: Role = isRole(p?.role) ? p.role : 'member'
      const disabled = isDisabled(u)
      return {
        id: u.id,
        name: p?.display_name ?? null,
        email: u.email ?? null,
        role,
        joinedAt: u.created_at,
        lastSignInAt: u.last_sign_in_at ?? null,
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
    invites: (invites.data ?? []).map((i) => ({
      id: i.id,
      email: i.email,
      name: i.name,
      note: i.note,
      role: i.role,
      createdAt: i.created_at,
      expiresAt: i.expires_at,
      expired: inviteState(i) === 'expired',
      by: names.get(i.created_by) ?? null,
    })),
  }
}

/** The person acted on, checked against what the caller may do. */
async function target(actor: Actor, id: unknown) {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(400, 'unknown_person')
  if (id === actor.id) throw new HttpError(403, 'Use Settings for your own account.')
  const [{ data: u, error }, { data: p }] = await Promise.all([
    admin().auth.admin.getUserById(id),
    admin().from('profiles').select('role, display_name').eq('user_id', id).maybeSingle(),
  ])
  if (error || !u.user) throw new HttpError(404, 'That account no longer exists.')
  const role: Role = isRole(p?.role) ? p.role : 'member'
  if (!canActOn(actor.role, role)) throw new HttpError(403, 'not_allowed')
  return { user: u.user, role, name: (p?.display_name as string | null) ?? null }
}

/** A role the caller may hand out in an invite or a new account (Member is always allowed). */
function roleToGive(actor: Actor, raw: unknown): Role {
  const role: Role = raw === undefined || raw === null ? 'member' : isRole(raw) ? raw : 'member'
  if (role !== 'member' && !canGiveRole(actor.role, role)) throw new HttpError(403, 'not_allowed')
  return role
}

export async function invite(actor: Actor, body: Json) {
  if (!(await canEncrypt())) throw new HttpError(500, 'app_secret_missing')
  const email = body.email ? cleanEmail(body.email) : null
  if (body.email && !email) throw new HttpError(400, 'That email doesn’t look right.')
  const name = cleanText(body.name, NAME_MAX)
  if (name === false) throw new HttpError(400, `Keep the name under ${NAME_MAX} characters.`)
  const note = cleanText(body.note, NOTE_MAX)
  if (note === false) throw new HttpError(400, `Keep the note under ${NOTE_MAX} characters.`)
  const role = roleToGive(actor, body.role)
  const token = newToken()
  const sealed = await encrypt(token)
  const { data, error } = await admin()
    .from('invites')
    .insert({
      token_hash: await hashToken(token),
      token_cipher: sealed.ciphertext,
      token_iv: sealed.iv,
      email,
      name,
      note,
      role,
      created_by: actor.id,
      expires_at: inviteExpiry(),
    })
    .select('id, expires_at')
    .single()
  if (error) throw error
  return { id: data.id, token, expiresAt: data.expires_at }
}

export async function inviteLink(id: unknown) {
  if (typeof id !== 'string') throw new HttpError(400, 'unknown_invite')
  const { data, error } = await admin()
    .from('invites')
    .select('token_cipher, token_iv, expires_at, used_at, cancelled_at')
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  if (!data || inviteState(data) !== 'pending') throw new HttpError(404, 'That invite isn’t open any more. Make a new one.')
  return { token: await decrypt(data.token_cipher, data.token_iv) }
}

export async function cancelInvite(id: unknown) {
  if (typeof id !== 'string') throw new HttpError(400, 'unknown_invite')
  const { error } = await admin().from('invites').update({ cancelled_at: new Date().toISOString() }).eq('id', id).is('used_at', null)
  if (error) throw error
  return { cancelled: true }
}

export async function add(actor: Actor, body: Json) {
  const email = cleanEmail(body.email)
  if (!email) throw new HttpError(400, 'That email doesn’t look right.')
  const name = cleanText(body.name, NAME_MAX)
  if (name === false) throw new HttpError(400, `Keep the name under ${NAME_MAX} characters.`)
  const problem = passwordProblem(body.password)
  if (problem) throw new HttpError(400, problem)
  const role = roleToGive(actor, body.role)
  const id = await createAccount({ email, password: body.password, name, role, mustChange: true })
  return { id }
}

export async function resetLink(actor: Actor, body: Json) {
  const t = await target(actor, body.id)
  if (!t.user.email) throw new HttpError(400, 'That account has no email.')
  const redirectTo = typeof body.redirectTo === 'string' ? body.redirectTo : undefined
  const { data, error } = await admin().auth.admin.generateLink({ type: 'recovery', email: t.user.email, options: { redirectTo } })
  if (error) throw error
  return { link: data.properties.action_link }
}

export async function setDisabled(actor: Actor, body: Json, disabled: boolean) {
  const t = await target(actor, body.id)
  const { error } = await admin().auth.admin.updateUserById(t.user.id, { ban_duration: disabled ? '876000h' : 'none' })
  if (error) throw error
  if (disabled) {
    const { error: e2 } = await admin().rpc('end_sessions', { target: t.user.id })
    if (e2) throw e2
  }
  return { disabled }
}

export async function remove(actor: Actor, body: Json) {
  const t = await target(actor, body.id)
  if (cleanEmail(body.confirmEmail) !== (t.user.email ?? '').toLowerCase()) throw new HttpError(400, 'Type their email exactly to confirm.')
  const { error } = await admin().auth.admin.deleteUser(t.user.id)
  if (error) throw error
  return { removed: true }
}

export async function setRole(actor: Actor, body: Json) {
  const t = await target(actor, body.id)
  if (!isRole(body.role) || !canGiveRole(actor.role, body.role)) throw new HttpError(403, 'not_allowed')
  const { error } = await admin().from('profiles').update({ role: body.role }).eq('user_id', t.user.id)
  if (error) throw error
  return { role: body.role }
}

export async function transferOwnership(actor: Actor, body: Json) {
  if (actor.role !== 'owner') throw new HttpError(403, 'not_allowed')
  const t = await target(actor, body.id)
  if (t.role !== 'admin') throw new HttpError(400, 'Only an Admin can become the Owner. Make them an Admin first.')
  const { error } = await admin().rpc('transfer_ownership', { from_user: actor.id, to_user: t.user.id })
  if (error) throw error
  return { owner: t.user.id }
}

export async function setSignup(actor: Actor, body: Json) {
  if (!isSignupMode(body.mode)) throw new HttpError(400, 'unknown_mode')
  await setSignupMode(body.mode, actor.id)
  return { signup: body.mode }
}
