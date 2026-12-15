// Settings → Connections → Jellyfin or Emby, with its optional Seerr.
import {
  RowActions,
  RowMessage,
  buttonClass,
  inputClass,
  primaryButtonClass,
  quietButtonClass,
  urlInputProps,
  type Note,
} from '../settingsParts'
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useAuth } from '../../lib/auth'
import {
  friendlyError,
  connectJellyfinSeerr,
  disconnectJellyfinSeerr,
  connectEmby,
  startJellyfin,
  unlinkJellyfin,
  useJellyfinSeerr,
  useJellyfinStatus,
  useProfile,
  waitForJellyfin,
} from '../../lib/integrations'
import { productLabel, setJfProduct, type JfProduct } from '../../lib/jfName'
import { undoable } from '../../lib/toast'
import { ConnectionItem, Connected, ConnectedSkeleton, Part, useFold, type ItemState } from '../connectionShell'
import { cleanUrl, hostOf, isCancel, recheckLibrary, useFieldError, useChangeAddress } from './shared'

/**
 * The Seerr paired with Jellyfin (a different one from Plex's). Signs in with its API key, which stays on the
 * server; requests are made as the Seerr user linked to your Jellyfin account when Seerr has one.
 */
function JellyfinSeerrPart({ serverLinked, name }: { serverLinked: boolean; name: string }) {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const info = useJellyfinSeerr()
  const change = useChangeAddress()
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [gone, setGone] = useState(false)
  const [note, setNote] = useState<Note>(null)
  const field = useFieldError(note)
  const configured = !!info.data?.configured && !gone

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['jellyfin-seerr', user?.id] }),
      queryClient.invalidateQueries({ queryKey: ['seerr'] }),
    ])

  async function save() {
    setBusy(true)
    setNote(null)
    try {
      const r = await connectJellyfinSeerr(cleanUrl(url), key.trim())
      // Only worth saying when requests won't go in as you.
      if (!r.matched)
        setNote({
          ok: true,
          text: `No Seerr user is linked to your ${name} account, so requests go in as ${r.seerrUser ?? 'the key’s owner'}.`,
        })
      setUrl('')
      setKey('')
      change.done()
      await refresh()
    } catch (err) {
      setNote({ ok: false, text: friendlyError(err) })
    } finally {
      setBusy(false)
    }
  }

  function disconnect() {
    setNote(null)
    undoable({
      message: `Disconnected Seerr for ${name}`,
      failMessage: 'Couldn’t disconnect Seerr. Try again.',
      hide: () => setGone(true),
      restore: () => setGone(false),
      commit: async () => {
        await disconnectJellyfinSeerr()
        await refresh()
        setGone(false)
      },
    })
  }

  if (!serverLinked && !configured && !info.isLoading) return null
  const host = info.data?.url ? hostOf(info.data.url) : ''
  return (
    <Part label="Requests" note="Seerr, optional">
      {info.isLoading ? (
        <ConnectedSkeleton label="Loading Seerr" />
      ) : configured && !change.editing ? (
        <>
          <Connected to={host || 'Seerr'} line={info.data?.seerrUser ? `requests as ${info.data.seerrUser}` : undefined} />
          <RowActions>
            <button
              ref={change.changeRef}
              type="button"
              onClick={change.start}
              aria-label={`Change Seerr for ${name}`}
              className={buttonClass}
            >
              Change
            </button>
            <button type="button" onClick={disconnect} aria-label={`Disconnect Seerr for ${name}`} className={quietButtonClass}>
              Disconnect
            </button>
          </RowActions>
        </>
      ) : (
        <>
          <form
            className="flex flex-wrap gap-2"
            onKeyDown={configured ? change.onKeyDown : undefined}
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
          >
            <input
              {...urlInputProps}
              {...field.fieldProps}
              ref={field.ref}
              autoFocus={change.editing}
              name="jellyfin-seerr-url"
              aria-label="Seerr address"
              placeholder={host || 'requests.example.com'}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className={`${inputClass} min-w-0 flex-[1_1_100%]`}
            />
            <input
              type="password"
              name="jellyfin-seerr-key"
              autoComplete="new-password"
              data-1p-ignore=""
              data-lpignore="true"
              spellCheck={false}
              aria-label="Seerr API key"
              placeholder="API key"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              className={`${inputClass} min-w-0 flex-[1_1_100%]`}
            />
            <button type="submit" disabled={busy || !url.trim() || !key.trim()} className={buttonClass}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              Connect Seerr
            </button>
            {configured && (
              <button type="button" onClick={change.stop} className={quietButtonClass}>
                Cancel
              </button>
            )}
          </form>
          <p className="text-xs text-faint">Find the API key in Seerr → Settings → General. It’s stored on On Deck’s server only.</p>
        </>
      )}
      <RowMessage id={field.msgId} note={note} />
    </Part>
  )
}

/**
 * Jellyfin: the server's address, then Quick Connect. On Deck shows a code, you enter it in Jellyfin (your
 * profile → Quick Connect), and the server signs On Deck in. No password is typed here.
 * Emby has no Quick Connect: address, username and password. The server keeps only the token Emby returns.
 */
export function MediaServerSection({ product }: { product: JfProduct }) {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const fold = useFold()
  const profile = useProfile()
  const jf = useJellyfinStatus()
  const name = productLabel(product)
  const change = useChangeAddress()
  const [url, setUrl] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState<{ code: string; server: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [gone, setGone] = useState(false)
  const [note, setNote] = useState<Note>(null)
  const field = useFieldError(note)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])
  const anyLinked = !!jf.data?.linked && !gone
  const linkedProduct: JfProduct = jf.data?.product ?? 'jellyfin'
  const linked = anyLinked && linkedProduct === product
  /** The other one is linked: this item can't be used until it's disconnected. */
  const otherLinked = anyLinked && linkedProduct !== product

  async function linkedNow() {
    setUrl('')
    setUsername('')
    setPassword('')
    change.done()
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['jellyfin', user?.id] }),
      queryClient.invalidateQueries({ queryKey: ['jellyfin-watch'] }),
    ])
    recheckLibrary(queryClient, user?.id)
  }

  async function connect() {
    setNote(null)
    setBusy(true)
    const base = cleanUrl(url)
    try {
      if (product === 'emby') {
        await connectEmby(base, username.trim(), password)
        setJfProduct('emby')
      } else {
        abort.current = new AbortController()
        const start = await startJellyfin(base)
        setPending({ code: start.code, server: start.server })
        await waitForJellyfin(base, start.secret, abort.current.signal)
        setJfProduct('jellyfin')
      }
      await linkedNow()
    } catch (err) {
      if (!isCancel(err)) setNote({ ok: false, text: friendlyError(err, name) })
    } finally {
      setPending(null)
      setBusy(false)
    }
  }

  function disconnect() {
    setNote(null)
    fold.close(product)
    undoable({
      message: `Disconnected ${name}`,
      failMessage: `Couldn’t disconnect ${name}. Try again.`,
      hide: () => setGone(true),
      restore: () => setGone(false),
      commit: async () => {
        await unlinkJellyfin()
        queryClient.removeQueries({ queryKey: ['jellyfin-watch'] })
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['jellyfin', user?.id] }),
          queryClient.invalidateQueries({ queryKey: ['library', user?.id] }),
        ])
        setGone(false)
      },
    })
  }

  const canSubmit = !!url.trim() && (product === 'jellyfin' || !!username.trim())
  const linkedHost = jf.data?.url ? hostOf(jf.data.url) : ''
  const details = [jf.data?.username ? `as ${jf.data.username}` : '', linkedHost].filter(Boolean).join(' · ') || undefined
  const serverName = jf.data?.server ?? name
  const state: ItemState = jf.isLoading
    ? { kind: 'loading' }
    : linked
      ? { kind: 'connected', to: serverName, line: details, synced: profile.data?.jellyfin_synced_at ?? null, importTo: '/import/jellyfin' }
      : otherLinked
        ? { kind: 'blocked', note: `Disconnect ${productLabel(linkedProduct)} to set up ${name}` }
        : { kind: 'setup' }

  // The address form: setting up, or changing the server of a linked one (that signs in again).
  const form = pending ? (
    <div role="status" className="space-y-2">
      <p className="text-sm text-fg">
        In {pending.server}: your profile → <span className="font-medium">Quick Connect</span>, enter
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-md border border-line bg-bg px-3 py-1.5 font-mono text-lg tracking-[0.2em] text-fg">
          <span aria-hidden="true">{pending.code}</span>
          <span className="sr-only">the code {pending.code.split('').join(' ')}</span>
        </span>
        <span className="flex items-center gap-1.5 text-sm text-muted">
          <Loader2 className="size-4 animate-spin" /> Waiting…
        </span>
      </div>
      {/* Focus moves here: the Connect button that had it is gone. */}
      <button type="button" autoFocus onClick={() => abort.current?.abort()} className={buttonClass}>
        Cancel
      </button>
    </div>
  ) : (
    <>
      <form
        className="flex flex-wrap gap-2"
        onKeyDown={linked ? change.onKeyDown : undefined}
        onSubmit={(e) => {
          e.preventDefault()
          void connect()
        }}
      >
        <input
          {...urlInputProps}
          {...field.fieldProps}
          ref={field.ref}
          autoFocus={change.editing}
          name={`${product}-url`}
          aria-label={`${name} address`}
          placeholder={(linked && linkedHost) || `${product}.example.com`}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          className={`${inputClass} min-w-0 flex-[1_1_100%]`}
        />
        {product === 'emby' && (
          <>
            <input
              name="emby-username"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-label="Emby username"
              placeholder="Username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className={`${inputClass} min-w-0 flex-[1_1_100%] sm:flex-[1_1_8rem]`}
            />
            <input
              type="password"
              name="emby-password"
              autoComplete="current-password"
              aria-label="Emby password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={`${inputClass} min-w-0 flex-[1_1_100%] sm:flex-[1_1_8rem]`}
            />
          </>
        )}
        <button type="submit" disabled={busy || !canSubmit} className={primaryButtonClass}>
          {busy && <Loader2 className="size-4 animate-spin" />}
          {linked ? 'Save' : `Connect ${name}`}
        </button>
        {linked && (
          <button type="button" onClick={change.stop} className={quietButtonClass}>
            Cancel
          </button>
        )}
      </form>
      <p className="text-xs text-faint">
        {product === 'emby'
          ? 'Needs a public https address. Your password goes to your Emby once; On Deck keeps only the sign-in Emby returns.'
          : 'Needs a public https address, with Quick Connect turned on in Jellyfin.'}
      </p>
    </>
  )

  return (
    <ConnectionItem
      id={product}
      name={name}
      tagline={`Your ${name} library`}
      blurb={`See what’s on your ${name}, sync what you’ve watched, and request what isn’t there.`}
      state={state}
    >
      {linked ? (
        <>
          <Part label="Server">
            {change.editing || pending ? (
              form
            ) : (
              <>
                <Connected to={serverName} line={details} />
                <RowActions>
                  <button
                    ref={change.changeRef}
                    type="button"
                    onClick={change.start}
                    aria-label={`Change ${name} server`}
                    className={buttonClass}
                  >
                    Change
                  </button>
                  <button type="button" onClick={disconnect} aria-label={`Disconnect ${name}`} className={quietButtonClass}>
                    Disconnect
                  </button>
                </RowActions>
              </>
            )}
            <RowMessage id={field.msgId} note={note} />
          </Part>
          <JellyfinSeerrPart serverLinked={linked} name={name} />
        </>
      ) : (
        <div className="space-y-2">
          {form}
          <RowMessage id={field.msgId} note={note} />
        </div>
      )}
    </ConnectionItem>
  )
}
