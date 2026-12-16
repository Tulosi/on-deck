// Roles and what each may do in the Admin area (docs/ONBOARDING-ADMIN.md → Roles). Plain data and functions with no
// Supabase calls, so the 1.0 self-hosted server can use them as they are.

export type Role = 'owner' | 'admin' | 'people_manager' | 'member'

export type Permission =
  | 'services' // see and change the service keys
  | 'email' // see and change the email settings
  | 'jobs' // see the background jobs
  | 'updates' // see whether a newer On Deck is out, and turn the check off (self-hosted)
  | 'people.view' // see who has an account and pending invites
  | 'people.invite' // invite, add directly, cancel invites
  | 'people.reset' // make password reset links
  | 'people.disable' // disable and enable accounts
  | 'people.remove' // delete accounts
  | 'people.roles' // change roles (see canGiveRole for which)
  | 'signup' // change who can join
  | 'ownership' // hand ownership to an admin

const GRANTS: Record<Role, readonly Permission[]> = {
  owner: [
    'services',
    'email',
    'jobs',
    'updates',
    'people.view',
    'people.invite',
    'people.reset',
    'people.disable',
    'people.remove',
    'people.roles',
    'signup',
    'ownership',
  ],
  admin: [
    'services',
    'email',
    'jobs',
    'updates',
    'people.view',
    'people.invite',
    'people.reset',
    'people.disable',
    'people.remove',
    'people.roles',
    'signup',
  ],
  people_manager: ['people.view', 'people.invite', 'people.reset', 'people.disable'],
  member: [],
}

export const ROLES: readonly Role[] = ['owner', 'admin', 'people_manager', 'member']

export const isRole = (v: unknown): v is Role => typeof v === 'string' && (ROLES as readonly string[]).includes(v)

export function can(role: Role, permission: Permission): boolean {
  return GRANTS[role].includes(permission)
}

export function permissionsOf(role: Role): Permission[] {
  return [...GRANTS[role]]
}

/** Which roles `giver` may hand out. Owner is never given this way (that's a hand-over of ownership). */
export function canGiveRole(giver: Role, role: Role): boolean {
  if (role === 'owner') return false
  if (giver === 'owner') return true
  if (giver === 'admin') return role === 'people_manager' || role === 'member'
  return false
}

/**
 * Whether `actor` may act on someone with role `target` (reset, disable, remove, change role). Nobody acts on the
 * owner through the Admin area; admins can't act on other admins; people managers only on members.
 */
export function canActOn(actor: Role, target: Role): boolean {
  if (target === 'owner') return false
  if (actor === 'owner') return true
  if (actor === 'admin') return target !== 'admin'
  if (actor === 'people_manager') return target === 'member'
  return false
}
