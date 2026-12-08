// Admin → Users: who can join, invites, adding accounts, and managing each person's account. Every action is
// checked on the server; this screen only shows what the server says the caller may do. Nobody's library shows
// here, only how many titles they have.
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import { useQueryClient } from '@tanstack/react-query'
import { Check, Copy, Loader2 } from 'lucide-react'
import {
  adminCall,
  inviteUrl,
  usePeople,
  useRefreshPeople,
  type PendingInvite,
  type Person,
  type PersonRole,
  type SignupMode,
} from '../lib/adminApi'
import { resetRedirectUrl } from '../lib/auth'
import { plainError } from '../lib/errors'
import { ROLE_NAMES } from '../lib/roles'
import { buttonClass, inputClass, primaryButtonClass, quietButtonClass } from '../pages/settingsParts'
import { ConfirmDialog } from './ConfirmDialog'
import { Bone, Loading } from './Skeleton'

const SIGNUP: { mode: SignupMode; label: string; about: string }[] = [
  { mode: 'invite_only', label: 'Invite only', about: 'You make invite links in Admin → Users and send them however you like.' },
  { mode: 'open', label: 'Open', about: 'Anyone who can reach this On Deck can make an account. Only for a private network.' },
  { mode: 'closed', label: 'Closed', about: 'No new accounts, not even with an invite.' },
]

const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

function ago(iso: string): string {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000)
  if (days < 1) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 30) return `${days} days ago`
  return shortDate(iso)
}

/** A random temporary password: 4 groups of 4 letters and digits, easy to read out. */
function tempPassword(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789'
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  const s = [...bytes].map((b) => chars[b % chars.length]).join('')
  return s.match(/.{4}/g)!.join('-')
}

export function AdminPeople() {
  const { data, isPending, error } = usePeople()
  const [open, setOpen] = useState<'invite' | 'add' | null>(null)
  const refresh = useRefreshPeople()
  const [made, setMade] = useState<{ token: string; expiresAt: string } | null>(null)
  const [inviting, setInviting] = useState(false)
  const [inviteProblem, setInviteProblem] = useState<string | null>(null)
  const makeInvite = async () => {
    setInviting(true)
    setInviteProblem(null)
    try {
      setMade(await adminCall<{ token: string; expiresAt: string }>('people.invite'))
      setOpen('invite')
      await refresh()
    } catch (err) {
      setInviteProblem(plainError(err, 'Couldn’t make the invite. Try again.'))
    } finally {
      setInviting(false)
    }
  }
  if (isPending)
    return (
      <Loading label="Loading users" className="space-y-2">
        {[0, 1, 2].map((i) => (
          <Bone key={i} className="h-16 rounded-lg" />
        ))}
      </Loading>
    )
  if (error) return <p className="text-sm text-bad">{plainError(error, 'Couldn’t load the users. Try again.')}</p>

  return (
    <div className="space-y-8">
      <WhoCanJoin mode={data.signup} canChange={data.canChangeSignup} />

      {data.canInvite && (
        <section className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void makeInvite()} disabled={inviting} className={primaryButtonClass}>
              {inviting && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Make an invite link
            </button>
            <button
              type="button"
              onClick={() => setOpen(open === 'add' ? null : 'add')}
              aria-expanded={open === 'add'}
              className={buttonClass}
            >
              Add an account directly
            </button>
          </div>
          {data.signup === 'closed' && (open || made) && (
            <p className="text-sm text-warn">Joining is closed, so invite links won’t work until you choose Invite only or Open.</p>
          )}
          {inviteProblem && (
            <p role="alert" className="text-sm text-bad">
              {inviteProblem}
            </p>
          )}
          {open === 'invite' && made && (
            <InviteLink
              made={made}
              onClose={() => {
                setOpen(null)
                setMade(null)
              }}
            />
          )}
          {open === 'add' && <AddForm roles={data.inviteRoles} onClose={() => setOpen(null)} />}
        </section>
      )}

      {data.invites.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-medium text-fg">Invites not used yet</h2>
          <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
            {data.invites.map((i) => (
              <InviteRow key={i.id} invite={i} canCopy={data.canCopyLinks} canManage={data.canInvite} />
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="text-sm font-medium text-fg">
          Users <span className="font-normal text-faint">{data.people.length}</span>
        </h2>
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
          {data.people.map((p) => (
            <PersonRow key={p.id} person={p} roles={data.givableRoles} />
          ))}
        </ul>
      </section>
    </div>
  )
}

/** The sign-up choice; also the setup guide's Who can join step, where `bare` drops the legend (the page has a heading). */
export function WhoCanJoin({ mode, canChange, bare }: { mode: SignupMode; canChange: boolean; bare?: boolean }) {
  const refresh = useRefreshPeople()
  const [busy, setBusy] = useState<SignupMode | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const name = useId()
  const pick = async (m: SignupMode) => {
    if (m === mode) return
    setBusy(m)
    setFailed(null)
    try {
      await adminCall('signup.set', { mode: m })
      await refresh()
    } catch (err) {
      setFailed(plainError(err, 'Couldn’t change it. Try again.'))
    } finally {
      setBusy(null)
    }
  }
  const current = SIGNUP.find((s) => s.mode === mode)!
  if (!canChange)
    return (
      <p className="text-sm text-muted">
        Who can join: <span className="text-fg">{current.label}</span>. {current.about}
      </p>
    )
  return (
    <fieldset className="space-y-2">
      <legend className={bare ? 'sr-only' : 'mb-2 text-sm font-medium text-fg'}>Who can join</legend>
      <div className="grid gap-2 sm:grid-cols-3">
        {SIGNUP.map((s) => (
          <label
            key={s.mode}
            className={clsx(
              'relative flex cursor-pointer flex-col gap-1 rounded-lg border p-3 has-focus-visible:outline-2 has-focus-visible:outline-accent',
              s.mode === mode ? 'border-accent bg-surface' : 'border-line hover:border-muted',
            )}
          >
            <input
              type="radio"
              name={name}
              checked={s.mode === mode}
              onChange={() => void pick(s.mode)}
              disabled={!!busy}
              className="sr-only"
            />
            <span className="flex items-center gap-2 text-sm text-fg">
              {s.label}
              {busy === s.mode && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
            </span>
            <span className="text-xs text-muted">{s.about}</span>
          </label>
        ))}
      </div>
      {failed && <p className="text-sm text-bad">{failed}</p>}
    </fieldset>
  )
}

/** A link to copy, with what it's for. */
function LinkBox({ link, children }: { link: string; children: ReactNode }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard blocked: the field is selectable.
    }
  }
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <input
          readOnly
          value={link}
          aria-label="Link"
          onFocus={(e) => e.currentTarget.select()}
          className={clsx(inputClass, 'min-w-0 flex-1 font-mono text-xs sm:text-xs')}
        />
        <button type="button" onClick={() => void copy()} className={buttonClass}>
          {copied ? <Check className="size-4 text-good" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <p className="text-xs text-muted">{children}</p>
    </div>
  )
}

function RolePicker({ roles, value, onChange }: { roles: PersonRole[]; value: PersonRole; onChange: (r: PersonRole) => void }) {
  if (roles.length < 2) return null
  return (
    <label className="block space-y-1">
      <span className="text-xs text-muted">Role</span>
      <select value={value} onChange={(e) => onChange(e.target.value as PersonRole)} className={clsx(inputClass, 'w-full')}>
        {roles.map((r) => (
          <option key={r} value={r}>
            {ROLE_NAMES[r]}
          </option>
        ))}
      </select>
    </label>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs text-muted">
        {label} {hint && <span className="text-faint">{hint}</span>}
      </span>
      {children}
    </label>
  )
}

/** An invite is just a link: one account, a Member, for 7 days. Change the role afterwards from their row. */
function InviteLink({ made, onClose }: { made: { token: string; expiresAt: string }; onClose: () => void }) {
  return (
    <div className="space-y-3 rounded-lg border border-line bg-surface p-4">
      <p className="text-sm text-fg">Invite link ready. Send it however you like.</p>
      <LinkBox link={inviteUrl(made.token)}>
        Makes one Member account, until {shortDate(made.expiresAt)}. You can change their role afterwards. It’s also under Invites not used
        yet, to copy again.
      </LinkBox>
      <button type="button" onClick={onClose} className={buttonClass}>
        Done
      </button>
    </div>
  )
}

function AddForm({ roles, onClose }: { roles: PersonRole[]; onClose: () => void }) {
  const refresh = useRefreshPeople()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState(tempPassword)
  const [role, setRole] = useState<PersonRole>('member')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [made, setMade] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setProblem(null)
    try {
      await adminCall('people.add', { name, email, password, role })
      setMade(true)
      await refresh()
    } catch (err) {
      setProblem(plainError(err, 'Couldn’t add the account. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  if (made)
    return (
      <div className="space-y-3 rounded-lg border border-line bg-surface p-4">
        <p className="text-sm text-fg">
          Account made for {email.trim()}. Pass on this temporary password; they’ll choose their own the first time they sign in.
        </p>
        <LinkBox link={password}>Shown only now. If it gets lost, make a reset link from their row.</LinkBox>
        <button type="button" onClick={onClose} className={buttonClass}>
          Done
        </button>
      </div>
    )

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3 rounded-lg border border-line bg-surface p-4">
      <p className="text-sm text-muted">For someone who won’t set it up themselves. You pass on the email and a temporary password.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            autoComplete="off"
            className={clsx(inputClass, 'w-full')}
          />
        </Field>
        <Field label="Email">
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className={clsx(inputClass, 'w-full')}
          />
        </Field>
      </div>
      <Field label="Temporary password" hint="made up for you; change it if you like">
        <input
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          minLength={8}
          autoComplete="off"
          spellCheck={false}
          className={clsx(inputClass, 'w-full font-mono')}
        />
      </Field>
      <RolePicker roles={roles} value={role} onChange={setRole} />
      {problem && (
        <p role="alert" className="text-sm text-bad">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={primaryButtonClass}>
          {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Add account
        </button>
        <button type="button" onClick={onClose} className={buttonClass}>
          Cancel
        </button>
      </div>
    </form>
  )
}

function InviteRow({ invite: i, canCopy, canManage }: { invite: PendingInvite; canCopy: boolean; canManage: boolean }) {
  const refresh = useRefreshPeople()
  const [busy, setBusy] = useState<'copy' | 'cancel' | null>(null)
  const [copied, setCopied] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const who = i.name ? `Invite for ${i.name}` : i.email ? `Invite for ${i.email}` : 'Invite link'

  const copy = async () => {
    setBusy('copy')
    setFailed(null)
    try {
      const { token } = await adminCall<{ token: string }>('people.inviteLink', { id: i.id })
      await navigator.clipboard.writeText(inviteUrl(token))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch (err) {
      setFailed(plainError(err, 'Couldn’t copy the link. Try again.'))
    } finally {
      setBusy(null)
    }
  }
  const cancel = async () => {
    setBusy('cancel')
    setFailed(null)
    try {
      await adminCall('people.cancelInvite', { id: i.id })
      await refresh()
    } catch (err) {
      setFailed(plainError(err, 'Couldn’t cancel the invite. Try again.'))
      setBusy(null)
    }
  }

  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-sm text-fg">
          {who}
          {i.role !== 'member' && <span className="ml-2 text-xs text-faint">{ROLE_NAMES[i.role]}</span>}
        </p>
        <p className={clsx('text-xs', i.expired ? 'text-warn' : 'text-faint')}>
          {i.expired ? `Expired ${shortDate(i.expiresAt)}` : `Expires ${shortDate(i.expiresAt)}`}
          {i.by && ` · from ${i.by}`}
        </p>
      </div>
      {i.name && i.email && <p className="text-xs text-muted">{i.email}</p>}
      {i.note && <p className="text-xs text-pretty text-muted">“{i.note}”</p>}
      {failed && <p className="text-xs text-bad">{failed}</p>}
      {canManage && (
        <div className="flex flex-wrap gap-2 pt-1">
          {!i.expired && canCopy && (
            <button type="button" onClick={() => void copy()} disabled={!!busy} className={buttonClass}>
              {busy === 'copy' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : copied ? (
                <Check className="size-4 text-good" aria-hidden="true" />
              ) : (
                <Copy className="size-4" aria-hidden="true" />
              )}
              {copied ? 'Copied' : 'Copy link'}
            </button>
          )}
          <button type="button" onClick={() => void cancel()} disabled={!!busy} className={quietButtonClass}>
            {busy === 'cancel' && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            {i.expired ? 'Remove' : 'Cancel invite'}
          </button>
        </div>
      )}
    </li>
  )
}

function PersonRow({ person: p, roles }: { person: Person; roles: PersonRole[] }) {
  const refresh = useRefreshPeople()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [resetLink, setResetLink] = useState<string | null>(null)
  const [asking, setAsking] = useState<'disable' | 'ownership' | 'remove' | null>(null)
  const [role, setRole] = useState<PersonRole>(p.role)
  const [typed, setTyped] = useState('')
  const panel = useId()
  const label = p.name ?? p.email ?? 'This person'
  const has = (a: Person['actions'][number]) => p.actions.includes(a)

  const run = async (key: string, action: string, extra: Record<string, unknown> = {}) => {
    setBusy(key)
    setFailed(null)
    try {
      const r = await adminCall<{ link?: string }>(action, { id: p.id, ...extra })
      if (r.link) setResetLink(r.link)
      setAsking(null)
      // Handing over ownership changes your own role too: re-read everything.
      await (action === 'people.transferOwnership' ? queryClient.invalidateQueries() : refresh())
    } catch (err) {
      setFailed(plainError(err, 'That didn’t work. Try again.'))
    } finally {
      setBusy(null)
    }
  }

  const meta = [
    `Joined ${shortDate(p.joinedAt)}`,
    p.lastSignInAt ? `last signed in ${ago(p.lastSignInAt)}` : 'hasn’t signed in yet',
    `${p.titles.toLocaleString()} ${p.titles === 1 ? 'title' : 'titles'}`,
  ].join(' · ')

  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm text-fg">
            {label}
            {p.you && <span className="ml-2 text-xs text-faint">You</span>}
            {p.disabled && <span className="ml-2 text-xs text-warn">Disabled</span>}
          </p>
          {p.name && p.email && <p className="truncate text-xs text-muted">{p.email}</p>}
          <p className="text-xs text-faint">
            <span className="text-muted">{ROLE_NAMES[p.role]}</span> · {meta}
            {p.mustChangePassword && ' · still on the temporary password'}
          </p>
        </div>
        {p.actions.length > 0 && (
          <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls={panel} className={buttonClass}>
            Manage
          </button>
        )}
      </div>

      {open && (
        <div id={panel} className="space-y-4 rounded-md border border-line bg-bg p-3">
          {has('reset') &&
            (resetLink ? (
              <LinkBox link={resetLink}>
                Send this to {label}. It opens a page to choose a new password, works once, and expires after about an hour.
              </LinkBox>
            ) : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <button
                  type="button"
                  onClick={() => void run('reset', 'people.resetLink', { redirectTo: resetRedirectUrl() })}
                  disabled={!!busy}
                  className={buttonClass}
                >
                  {busy === 'reset' && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Make a password reset link
                </button>
                <span className="text-xs text-muted">For you to pass on; nothing is emailed.</span>
              </div>
            ))}

          {has('role') && roles.length > 0 && (
            <div className="flex flex-wrap items-end gap-2">
              <label className="space-y-1">
                <span className="block text-xs text-muted">Role</span>
                <select value={role} onChange={(e) => setRole(e.target.value as PersonRole)} className={inputClass}>
                  {[...new Set([p.role, ...roles])].map((r) => (
                    <option key={r} value={r} disabled={!roles.includes(r)}>
                      {ROLE_NAMES[r]}
                    </option>
                  ))}
                </select>
              </label>
              {role !== p.role && (
                <button
                  type="button"
                  onClick={() => void run('role', 'people.setRole', { role })}
                  disabled={!!busy}
                  className={primaryButtonClass}
                >
                  {busy === 'role' && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Change role
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {has('enable') && (
              <button type="button" onClick={() => void run('enable', 'people.enable')} disabled={!!busy} className={buttonClass}>
                {busy === 'enable' && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Enable account
              </button>
            )}
            {has('disable') && (
              <button type="button" onClick={() => setAsking('disable')} disabled={!!busy} className={buttonClass}>
                Disable account
              </button>
            )}
            {has('ownership') && (
              <button type="button" onClick={() => setAsking('ownership')} disabled={!!busy} className={buttonClass}>
                Make them the Owner
              </button>
            )}
            {has('remove') && (
              <button
                type="button"
                onClick={() => setAsking(asking === 'remove' ? null : 'remove')}
                disabled={!!busy}
                className={quietButtonClass}
              >
                Remove account
              </button>
            )}
          </div>

          {asking === 'remove' && (
            <div className="space-y-3 rounded-md border border-bad/40 p-3">
              <p className="text-sm text-fg">
                Remove {label} and everything in their account: {p.titles.toLocaleString()} {p.titles === 1 ? 'title' : 'titles'}, their
                history, collections and connections. This can’t be undone.
                {has('disable') && ' If they might come back, disable the account instead.'}
              </p>
              <Field label={`Type ${p.email ?? 'their email'} to confirm`}>
                <input
                  type="email"
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className={clsx(inputClass, 'w-full')}
                />
              </Field>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void run('remove', 'people.remove', { confirmEmail: typed })}
                  disabled={!!busy || typed.trim().toLowerCase() !== (p.email ?? '').toLowerCase()}
                  className="flex h-11 items-center gap-2 rounded-md bg-bad px-3 text-sm font-medium text-white hover:brightness-95 disabled:opacity-50 sm:h-9"
                >
                  {busy === 'remove' && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Remove for good
                </button>
                <button type="button" onClick={() => setAsking(null)} className={buttonClass}>
                  Keep the account
                </button>
              </div>
            </div>
          )}

          {failed && (
            <p role="alert" className="text-sm text-bad">
              {failed}
            </p>
          )}
        </div>
      )}

      {asking === 'disable' && (
        <ConfirmDialog
          title={`Disable ${label}?`}
          confirmLabel="Disable account"
          onConfirm={() => void run('disable', 'people.disable')}
          onClose={() => setAsking(null)}
        >
          They’re signed out everywhere and can’t sign in until you enable the account again. Their library is kept.
        </ConfirmDialog>
      )}
      {asking === 'ownership' && (
        <ConfirmDialog
          title={`Make ${label} the Owner?`}
          confirmLabel="Hand over ownership"
          onConfirm={() => void run('ownership', 'people.transferOwnership')}
          onClose={() => setAsking(null)}
        >
          You become an Admin. Only the new Owner can hand it back.
        </ConfirmDialog>
      )}
    </li>
  )
}
