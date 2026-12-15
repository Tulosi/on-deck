// Joining this On Deck, for people without an account yet (no sign-in needed). Accounts can only be made here, so
// the server enforces who can join (Admin → Users): invite only, open or closed.
//   { action: 'signup.mode' } → { signup }
//   { action: 'invite.check', token } → { state, inviter, note, email, name }
//   { action: 'invite.accept', token, name, email, password } → { email }
//   { action: 'signup.create', name, email, password } → { email } (only while sign-up is open)
import { admin, HttpError, json, serve } from '../_shared/http.ts'
import { cleanEmail, cleanText, hashToken, inviteState, looksLikeToken, NAME_MAX, passwordProblem } from '../_shared/admin/invites.ts'
import { callerOf, tooMany } from '../_shared/rateLimit.ts'
import { isRole } from '../_shared/admin/roles.ts'
import { createAccount, displayNameOf, signupMode } from '../_shared/people.ts'

// deno-lint-ignore no-explicit-any
type Json = Record<string, any>

async function inviteFor(token: unknown) {
  if (!looksLikeToken(token)) return null
  const { data, error } = await admin()
    .from('invites')
    .select('id, email, name, note, role, created_by, expires_at, used_at, cancelled_at')
    .eq('token_hash', await hashToken(token))
    .maybeSingle()
  if (error) throw error
  return data
}

async function check(token: unknown) {
  const inv = await inviteFor(token)
  if (!inv) return { state: 'not_found' }
  const state = inviteState(inv)
  if (state !== 'pending') return { state }
  return { state, inviter: await displayNameOf(inv.created_by), note: inv.note, email: inv.email, name: inv.name }
}

async function details(body: Json, fixedEmail: string | null) {
  const email = fixedEmail ?? cleanEmail(body.email)
  if (!email) throw new HttpError(400, 'That email doesn’t look right.')
  const name = cleanText(body.name, NAME_MAX)
  if (name === false) throw new HttpError(400, `Keep your name under ${NAME_MAX} characters.`)
  const problem = await passwordProblem(body.password)
  if (problem) throw new HttpError(400, problem)
  return { email, name, password: body.password as string }
}

async function accept(body: Json) {
  const inv = await inviteFor(body.token)
  if (!inv || inviteState(inv) !== 'pending') throw new HttpError(410, 'This invite can’t be used any more. Ask for a new one.')
  const d = await details(body, inv.email)
  // Claim it first, so two tabs can't both use one invite.
  const now = new Date().toISOString()
  const { data: claimed, error } = await admin()
    .from('invites')
    .update({ used_at: now })
    .eq('id', inv.id)
    .is('used_at', null)
    .is('cancelled_at', null)
    .gt('expires_at', now)
    .select('id')
  if (error) throw error
  if (!claimed?.length) throw new HttpError(410, 'This invite can’t be used any more. Ask for a new one.')
  try {
    const id = await createAccount({ ...d, role: isRole(inv.role) && inv.role !== 'owner' ? inv.role : 'member' })
    await admin().from('invites').update({ used_by: id }).eq('id', inv.id)
  } catch (err) {
    await admin().from('invites').update({ used_at: null }).eq('id', inv.id)
    throw err
  }
  return { email: d.email }
}

async function create(body: Json) {
  if ((await signupMode()) !== 'open')
    throw new HttpError(403, 'New accounts are by invite only here. Ask the person who runs this On Deck.')
  const d = await details(body, null)
  await createAccount({ ...d, role: 'member' })
  return { email: d.email }
}

serve(
  async (req) => {
    if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed')
    const body = ((await req.json().catch(() => null)) ?? {}) as Json
    // Making an account, or guessing at an invite, is slowed down per caller; just looking up the sign-up mode isn't.
    const who = callerOf(req)
    const tooFast =
      body.action === 'signup.create' || body.action === 'invite.accept'
        ? tooMany(`make:${who}`, 8, 15 * 60_000)
        : body.action === 'invite.check'
          ? tooMany(`check:${who}`, 40, 15 * 60_000)
          : false
    if (tooFast) throw new HttpError(429, 'Too many tries. Wait a few minutes, then try again.')
    switch (body.action) {
      case 'signup.mode':
        return json({ signup: await signupMode() })
      case 'invite.check':
        return json(await check(body.token))
      case 'invite.accept':
        return json(await accept(body))
      case 'signup.create':
        return json(await create(body))
      default:
        throw new HttpError(400, 'unknown_action')
    }
  },
  { strictCors: true },
)
