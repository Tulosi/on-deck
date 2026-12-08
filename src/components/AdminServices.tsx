// Admin → Services: every outside service On Deck uses, whether it's working, and its key. Keys are entered here and
// tested before they're saved; the browser never sees a saved key, only its last four characters.
import { useState, type FormEvent } from 'react'
import clsx from 'clsx'
import { Link } from 'react-router-dom'
import { ExternalLink, Eye, EyeOff, Loader2 } from 'lucide-react'
import { adminCall, useRefreshServices, useServices, type AdminService, type CheckReply, type ServiceState } from '../lib/adminApi'
import { plainError } from '../lib/errors'
import { buttonClass, inputClass, primaryButtonClass, quietButtonClass } from '../pages/settingsParts'
import { Bone, Loading } from './Skeleton'

export const STATE: Record<ServiceState, { text: string; tone: string }> = {
  ok: { text: 'Working', tone: 'text-good' },
  limited: { text: 'Limit reached for now', tone: 'text-warn' },
  refused: { text: 'Key refused', tone: 'text-bad' },
  error: { text: 'Not answering', tone: 'text-bad' },
  unchecked: { text: 'Saved, not tested', tone: 'text-muted' },
  off: { text: 'Not set up', tone: 'text-faint' },
}

const NEED: Record<AdminService['need'], string> = {
  built_in: 'Built in',
  needed: 'Needed',
  optional: 'Optional',
}

const DAY = 86_400_000

function ago(iso: string): string {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  return days === 1 ? 'yesterday' : `${days} days ago`
}

const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

const host = (url: string) => new URL(url).host.replace(/^www\./, '')

export function AdminServices() {
  const { data, isPending, error } = useServices()
  if (isPending)
    return (
      <Loading label="Loading services" className="space-y-2">
        {[0, 1, 2].map((i) => (
          <Bone key={i} className="h-20 rounded-lg" />
        ))}
      </Loading>
    )
  if (error) return <p className="text-sm text-bad">{plainError(error, 'Couldn’t load the services. Try again.')}</p>
  return (
    <div className="space-y-3">
      {!data.canSave && (
        <p className="rounded-lg border border-warn/40 bg-warn/10 px-4 py-3 text-sm text-fg">
          Keys can’t be saved here yet: the server’s install key (APP_SECRET) isn’t set. Services keep using the keys set on the server.
        </p>
      )}
      <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
        {data.services.map((s) => (
          <ServiceRow key={s.id} service={s} canSave={data.canSave} />
        ))}
      </ul>
    </div>
  )
}

function ServiceRow({ service: s, canSave }: { service: AdminService; canSave: boolean }) {
  const refresh = useRefreshServices()
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState<'test' | 'clear' | null>(null)
  const [reply, setReply] = useState<CheckReply | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  const state: ServiceState = s.source === 'none' ? 'off' : (s.status?.state ?? 'unchecked')
  const shown = s.source !== 'none' && !s.status ? { text: 'Not tested yet', tone: 'text-muted' } : STATE[state]
  const expires = s.status?.expiresAt
  const expiringSoon = !!expires && Date.parse(expires) - Date.now() < 14 * DAY

  const run = async (kind: 'test' | 'clear') => {
    setBusy(kind)
    setFailed(null)
    setReply(null)
    try {
      if (kind === 'test') setReply(await adminCall<CheckReply>('services.test', { service: s.id }))
      else await adminCall('services.clear', { service: s.id })
      await refresh()
    } catch (err) {
      setFailed(plainError(err, kind === 'test' ? 'Couldn’t run the test. Try again.' : 'Couldn’t remove the key. Try again.'))
    } finally {
      setBusy(null)
    }
  }

  const sourceText =
    s.source === 'saved'
      ? `Saved here ••••${s.last4 ?? ''}${s.savedAt ? `, ${shortDate(s.savedAt)}` : ''}`
      : s.source === 'built_in'
        ? 'Using On Deck’s built-in key'
        : s.source === 'server'
          ? 'Set on the server'
          : null

  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-sm font-medium text-fg">
          {s.name} <span className="ml-1 text-xs font-normal text-faint">{NEED[s.need]}</span>
        </p>
        <p className={clsx('text-xs', shown.tone)}>
          {shown.text}
          {s.status?.checkedAt && s.source !== 'none' && <span className="text-faint"> · checked {ago(s.status.checkedAt)}</span>}
        </p>
      </div>
      <p className="text-xs text-muted">{s.powers}</p>
      {(sourceText || expires) && (
        <p className="text-xs text-faint">
          {sourceText}
          {expires && (
            <span className={clsx(expiringSoon && 'text-warn')}>
              {sourceText ? ' · ' : ''}
              {Date.parse(expires) < Date.now() ? 'Expired' : 'Expires'} {shortDate(expires)}
            </span>
          )}
        </p>
      )}
      {s.status && s.status.state !== 'ok' && s.source !== 'none' && !reply && <p className="text-xs text-muted">{s.status.message}</p>}
      {reply && (
        <p role="status" className={clsx('text-xs', reply.state === 'ok' ? 'text-good' : STATE[reply.state].tone)}>
          {reply.message}
        </p>
      )}
      {failed && <p className="text-xs text-bad">{failed}</p>}
      {s.note && editing && <p className="text-xs text-muted">{s.note}</p>}

      {editing ? (
        <KeyForm
          service={s}
          onDone={async (r) => {
            setEditing(false)
            setReply(r)
            await refresh()
          }}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {s.source === 'none' || s.source === 'built_in' ? (
            <Link
              to={`/admin/setup?step=${s.id}&from=services`}
              aria-disabled={!canSave || undefined}
              onClick={(e) => !canSave && e.preventDefault()}
              className={clsx(buttonClass, !canSave && 'pointer-events-none opacity-60')}
            >
              {s.source === 'none' ? 'Set up' : 'Use my own key'}
            </Link>
          ) : (
            <button type="button" onClick={() => setEditing(true)} disabled={!canSave} className={buttonClass}>
              Replace key
            </button>
          )}
          {s.source !== 'none' && (
            <button type="button" onClick={() => void run('test')} disabled={!!busy} className={buttonClass}>
              {busy === 'test' && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Test
            </button>
          )}
          {s.source === 'saved' && (
            <button type="button" onClick={() => void run('clear')} disabled={!!busy} className={quietButtonClass}>
              {busy === 'clear' && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              {s.need === 'built_in' ? 'Use the built-in key again' : 'Remove saved key'}
            </button>
          )}
        </div>
      )}
    </li>
  )
}

/** The key fields and Test and save. Services shows it inline; the setup guide shows it under its steps, without the
 *  key-page link (the steps have their own) and without Cancel. */
export function KeyForm({
  service: s,
  onDone,
  onCancel,
  keyLink = true,
}: {
  service: AdminService
  onDone: (r: CheckReply) => void
  onCancel?: () => void
  keyLink?: boolean
}) {
  const [values, setValues] = useState<Record<string, string>>({})
  const [show, setShow] = useState(false)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setProblem(null)
    try {
      const r = await adminCall<CheckReply>('services.save', { service: s.id, values })
      if (r.saved) onDone(r)
      else setProblem(r.message)
    } catch (err) {
      setProblem(plainError(err, 'Couldn’t save the key. Try again.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3 rounded-md border border-line bg-bg p-3">
      {keyLink && (
        <a
          href={s.keyPage}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-xs text-accent-ink hover:underline"
        >
          Get a key at {host(s.keyPage)} <ExternalLink className="size-3" aria-hidden="true" />
        </a>
      )}
      {s.fields.map((f, i) => (
        <label key={f.name} className="block space-y-1">
          <span className="text-xs text-muted">{f.label}</span>
          <input
            type={show ? 'text' : 'password'}
            value={values[f.name] ?? ''}
            onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
            placeholder={f.placeholder}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus={i === 0}
            className={clsx(inputClass, 'w-full font-mono')}
          />
        </label>
      ))}
      {problem && (
        <p role="alert" className="text-xs text-bad">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={saving} className={primaryButtonClass}>
          {saving && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} {saving ? 'Testing' : 'Test and save'}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className={buttonClass}>
            Cancel
          </button>
        )}
        <button
          type="button"
          onClick={() => setShow((v) => !v)}
          aria-pressed={show}
          className="hit ml-auto flex items-center gap-1 text-xs text-muted hover:text-fg"
        >
          {show ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
          {show ? 'Hide' : 'Show'}
        </button>
      </div>
    </form>
  )
}
