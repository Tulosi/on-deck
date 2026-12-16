// Admin: "On Deck 1.3.0 is available" for a self-hosted server. The server looks once a day (a plain request for the
// latest release; nothing about this install is sent) and can be told to stop. Nothing here installs anything: it shows
// the command to run, because the app can't restart its own container.
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, Loader2 } from 'lucide-react'
import { adminCall, useUpdates, type UpdateInfo } from '../lib/adminApi'
import { useAuth } from '../lib/auth'
import { plainError } from '../lib/errors'
import { ago } from '../lib/relativeTime'
import { buttonClass, primaryButtonClass } from '../pages/settingsParts'
import { ConfirmDialog } from './ConfirmDialog'

function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex items-center gap-2 rounded-md border border-line bg-canvas px-3 py-2">
      <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap text-xs text-fg">{text}</code>
      <button
        type="button"
        aria-label={copied ? 'Copied' : `Copy: ${text}`}
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(() => {
            setCopied(true)
            window.setTimeout(() => setCopied(false), 1500)
          })
        }}
        className="flex size-9 shrink-0 items-center justify-center rounded-md text-muted hover:text-fg"
      >
        {copied ? <Check className="size-4 text-good" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      </button>
    </div>
  )
}

/** After "Update now" the server restarts: wait for it to answer as the new version (or as itself again), then reload. */
async function waitForServer(version: string, ms = 150_000): Promise<'came-back' | 'timeout'> {
  const until = Date.now() + ms
  await new Promise((r) => setTimeout(r, 3000))
  while (Date.now() < until) {
    try {
      const r = await fetch('/healthz', { cache: 'no-store' })
      const body = r.ok ? await r.json() : null
      if (body?.ok && body.version === version) return 'came-back'
    } catch {
      // Restarting.
    }
    await new Promise((r) => setTimeout(r, 2000))
  }
  return 'timeout'
}

export function AdminUpdates() {
  const { data } = useUpdates(true)
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const key = ['admin', 'updates', user?.id]
  const [confirm, setConfirm] = useState<'apply' | 'rollback' | null>(null)
  const [restarting, setRestarting] = useState<string | null>(null)
  const restart = useMutation({
    mutationFn: async (action: 'updates.apply' | 'updates.rollback') => {
      const r = await adminCall<{ restarting: true; to: string }>(action)
      setRestarting(r.to)
      const outcome = await waitForServer(r.to)
      // Rolled back by the launcher, or slow: reload either way, and the page says what happened.
      return outcome
    },
    onSuccess: () => window.location.reload(),
    onError: () => setRestarting(null),
  })
  const act = useMutation({
    mutationFn: (a: { action: 'updates.check' | 'updates.set'; enabled?: boolean }) =>
      adminCall<UpdateInfo>(a.action, { enabled: a.enabled }),
    onSuccess: (next) => queryClient.setQueryData(key, next),
  })
  if (!data?.supported) return null

  if (restarting)
    return (
      <section
        aria-label="Updating"
        role="status"
        className="flex items-center gap-3 rounded-lg border border-accent/50 bg-surface px-4 py-3 text-sm text-fg"
      >
        <Loader2 className="size-4 animate-spin" aria-hidden />
        Installing {restarting}. The server restarts, and this page reloads when it’s back. If it can’t start, it goes back to the version
        before.
      </section>
    )

  const busy = act.isPending || restart.isPending
  const failed = act.error || restart.error ? plainError(act.error ?? restart.error, 'Couldn’t do that. Try again.') : null
  const checked = data.checkedAt ? `checked ${ago(data.checkedAt)}` : 'not checked yet'
  const last = data.lastResult

  const result = last && (
    <p
      role={last.ok ? undefined : 'alert'}
      className={last.ok ? 'text-sm text-muted' : 'rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-fg'}
    >
      {last.ok ? `Updated ${ago(last.at)}: ` : `The last update didn’t work (${ago(last.at)}): `}
      {last.message}
    </p>
  )

  const dialogs = (
    <>
      {confirm === 'apply' && data.latest && (
        <ConfirmDialog
          title={`Update to ${data.latest.version}?`}
          confirmLabel="Update now"
          busy={restart.isPending}
          error={failed}
          onConfirm={() => restart.mutate('updates.apply')}
          onClose={() => {
            setConfirm(null)
            restart.reset()
          }}
        >
          <p className="text-sm text-muted">
            The server downloads the update, checks its signature, backs up your data, and restarts. It takes about a minute. Nobody is
            signed out; open pages just reload. If the new version can’t start, it goes back to this one by itself.
          </p>
        </ConfirmDialog>
      )}
      {confirm === 'rollback' && data.rollbackTo && (
        <ConfirmDialog
          title={`Go back to ${data.rollbackTo}?`}
          confirmLabel="Roll back"
          busy={restart.isPending}
          error={failed}
          onConfirm={() => restart.mutate('updates.rollback')}
          onClose={() => {
            setConfirm(null)
            restart.reset()
          }}
        >
          <p className="text-sm text-muted">
            Your data stays as it is. If the older version can’t read data the update changed, it stays on the current version and says so.
          </p>
        </ConfirmDialog>
      )}
    </>
  )

  if (data.available && data.latest) {
    const commands = (
      <div className="space-y-2">
        <p className="text-sm text-muted">
          {data.latest.imageOnly ? 'This one has to be installed by pulling the new image. ' : ''}
          Pull the new image and recreate the container. Everything you’ve set up stays, because it’s all in your data folder.
        </p>
        {data.pull && <Command text={data.pull} />}
        <p className="text-sm text-faint">With Docker Compose:</p>
        <Command text={data.compose} />
        <p className="text-sm text-faint">On Synology, Unraid or TrueNAS, use the platform’s own update button for this container.</p>
      </div>
    )
    return (
      <section aria-label="Update available" className="space-y-3 rounded-lg border border-accent/50 bg-surface px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-fg">{data.latest.name} is available</h2>
          <p className="text-sm text-muted">You’re running {data.current}.</p>
        </div>
        {data.latest.notes && (
          <details className="text-sm">
            <summary className="cursor-pointer text-accent-ink hover:underline">What’s new</summary>
            <p className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap text-muted">{data.latest.notes}</p>
          </details>
        )}
        {result}
        {data.canApply ? (
          <>
            <details className="text-sm">
              <summary className="cursor-pointer text-muted hover:text-fg">Update with a command instead</summary>
              <div className="mt-2">{commands}</div>
            </details>
          </>
        ) : (
          <>
            {data.applyNote && <p className="text-sm text-muted">{data.applyNote}</p>}
            {commands}
          </>
        )}
        <div className="flex flex-wrap items-center gap-3">
          {data.canApply && (
            <button type="button" className={primaryButtonClass} disabled={busy} onClick={() => setConfirm('apply')}>
              Update now
            </button>
          )}
          {data.latest.url && (
            <a href={data.latest.url} target="_blank" rel="noreferrer" className={data.canApply ? buttonClass : primaryButtonClass}>
              Release notes<span className="sr-only"> (opens in a new tab)</span>
            </a>
          )}
          <button type="button" className={buttonClass} disabled={busy} onClick={() => act.mutate({ action: 'updates.check' })}>
            {act.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />}Check again
          </button>
        </div>
        {failed && !confirm && (
          <p role="alert" className="text-sm text-bad">
            {failed}
          </p>
        )}
        {dialogs}
      </section>
    )
  }

  return (
    <section aria-label="Updates" className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="min-w-0 text-muted">
          {!data.current
            ? 'This is a development build, so it can’t tell whether it’s out of date.'
            : !data.enabled
              ? `On Deck ${data.current}. Update checks are off.`
              : data.error
                ? `On Deck ${data.current}. ${data.error}`
                : `On Deck ${data.current} is the latest (${checked}).`}
        </p>
        {data.current && (
          <div className="flex items-center gap-3">
            {data.enabled && (
              <button
                type="button"
                className="text-accent-ink hover:underline disabled:opacity-60"
                disabled={busy}
                onClick={() => act.mutate({ action: 'updates.check' })}
              >
                {act.isPending ? 'Checking…' : 'Check now'}
              </button>
            )}
            {data.rollbackTo && (
              <button
                type="button"
                className="text-muted hover:text-fg disabled:opacity-60"
                disabled={busy}
                onClick={() => setConfirm('rollback')}
              >
                Roll back to {data.rollbackTo}
              </button>
            )}
            <button
              type="button"
              className="text-muted hover:text-fg disabled:opacity-60"
              disabled={busy}
              onClick={() => act.mutate({ action: 'updates.set', enabled: !data.enabled })}
            >
              {data.enabled ? 'Stop checking' : 'Turn on'}
            </button>
          </div>
        )}
      </div>
      {result}
      {failed && !confirm && (
        <p role="alert" className="text-bad">
          {failed}
        </p>
      )}
      {dialogs}
    </section>
  )
}
