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

export function AdminUpdates() {
  const { data } = useUpdates(true)
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const key = ['admin', 'updates', user?.id]
  const act = useMutation({
    mutationFn: (a: { action: 'updates.check' | 'updates.set'; enabled?: boolean }) =>
      adminCall<UpdateInfo>(a.action, { enabled: a.enabled }),
    onSuccess: (next) => queryClient.setQueryData(key, next),
  })
  if (!data?.supported) return null

  const busy = act.isPending
  const failed = act.error ? plainError(act.error, 'Couldn’t do that. Try again.') : null
  const checked = data.checkedAt ? `checked ${ago(data.checkedAt)}` : 'not checked yet'

  if (data.available && data.latest) {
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
        <div className="space-y-2">
          <p className="text-sm text-muted">
            {data.latest.imageOnly ? 'This one has to be installed by pulling the new image. ' : ''}
            Update by pulling the new image and recreating the container. Everything you’ve set up stays, because it’s all in your data
            folder.
          </p>
          {data.pull && <Command text={data.pull} />}
          <p className="text-sm text-faint">With Docker Compose:</p>
          <Command text={data.compose} />
          <p className="text-sm text-faint">On Synology, Unraid or TrueNAS, use the platform’s own update button for this container.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {data.latest.url && (
            <a href={data.latest.url} target="_blank" rel="noreferrer" className={primaryButtonClass}>
              Release notes<span className="sr-only"> (opens in a new tab)</span>
            </a>
          )}
          <button type="button" className={buttonClass} disabled={busy} onClick={() => act.mutate({ action: 'updates.check' })}>
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}Check again
          </button>
        </div>
        {failed && (
          <p role="alert" className="text-sm text-bad">
            {failed}
          </p>
        )}
      </section>
    )
  }

  return (
    <section aria-label="Updates" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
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
              {busy ? 'Checking…' : 'Check now'}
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
      {failed && (
        <p role="alert" className="w-full text-bad">
          {failed}
        </p>
      )}
    </section>
  )
}
