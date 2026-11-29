// Settings → Connections — Steam, Plex, Seerr and Jellyfin.
import { Section, buttonClass, primaryButtonClass, Toggle, inputClass } from './settingsParts'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Loader2, X } from 'lucide-react'
import { useAuth } from '../lib/auth'
import {
  friendlyError,
  linkPlex,
  connectJellyfinSeerr,
  disconnectJellyfinSeerr,
  startJellyfin,
  testSeerr,
  unlinkJellyfin,
  unlinkPlex,
  useJellyfinSeerr,
  useJellyfinStatus,
  usePlexStatus,
  useProfile,
  useUpdateProfile,
  waitForJellyfin,
} from '../lib/integrations'
import { refreshAvailability } from '../lib/library'
import { checkSteamOwned, startSteamLogin, steamReplyParams, unlinkSteam, verifySteam } from '../lib/steam'

/** A typed server address: trims it, drops trailing slashes, and adds https:// when no scheme was typed (blank stays blank). */
function cleanUrl(raw: string): string {
  const t = raw.trim().replace(/\/+$/, '')
  if (!t || /^[a-z][a-z0-9+.-]*:\/\//i.test(t)) return t
  return `https://${t}`
}

export function SteamSection() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const profile = useProfile()
  const updateProfile = useUpdateProfile()
  const location = useLocation()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const handled = useRef(false)

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['profile', user?.id] }),
      queryClient.invalidateQueries({ queryKey: ['library', user?.id] }),
    ])

  async function checkLibrary() {
    const r = await checkSteamOwned()
    await refresh()
    if (r.private) {
      setMessage({
        ok: false,
        text: 'Your Steam game details are private, so On Deck can’t see your library. Set Steam → Profile → Edit Profile → Privacy → Game details to Public.',
      })
    } else {
      setMessage({
        ok: true,
        text:
          [
            r.newlyOwned ? `Marked ${r.newlyOwned} game${r.newlyOwned === 1 ? '' : 's'} as In your library.` : '',
            r.newlyStarted ? `Moved ${r.newlyStarted} to In progress (played on Steam).` : '',
          ]
            .filter(Boolean)
            .join(' ') || 'Library checked. Nothing new to mark.',
      })
    }
  }

  // Returning from Steam's sign-in page: verify the reply on the server, then tidy the URL.
  useEffect(() => {
    const params = steamReplyParams(location.search)
    if (!params || handled.current) return
    handled.current = true
    navigate('/settings', { replace: true })
    setBusy(true)
    verifySteam(params)
      .then(async (r) => {
        await refresh()
        setMessage({ ok: true, text: `Connected to Steam as ${r.name ?? r.steamId}.` })
        await checkLibrary()
      })
      .catch((err) => setMessage({ ok: false, text: friendlyError(err) }))
      .finally(() => setBusy(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search])

  async function run(fn: () => Promise<unknown>) {
    setBusy(true)
    setMessage(null)
    try {
      await fn()
    } catch (err) {
      setMessage({ ok: false, text: friendlyError(err) })
    } finally {
      setBusy(false)
    }
  }

  const linked = !!profile.data?.steam_id
  return (
    <Section
      sub
      title="Steam"
      description="Connect Steam so games you own are marked In your library, and games you’ve played move to In progress."
    >
      {profile.isLoading ? (
        <Loader2 className="size-4 animate-spin text-muted" />
      ) : linked ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-1.5 text-sm text-good">
            <Check className="size-4" /> Connected as {profile.data?.steam_name ?? profile.data?.steam_id}
          </span>
          <button type="button" onClick={() => run(checkLibrary)} disabled={busy} className={buttonClass}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            Check Steam library
          </button>
          <Link to="/import/steam" className={primaryButtonClass}>
            Import from Steam…
          </Link>
          <button
            type="button"
            onClick={() =>
              run(async () => {
                await unlinkSteam()
                await refresh()
              })
            }
            disabled={busy}
            className={buttonClass}
          >
            Disconnect
          </button>
        </div>
      ) : (
        <button type="button" onClick={startSteamLogin} disabled={busy} className={primaryButtonClass}>
          {busy && <Loader2 className="size-4 animate-spin" />}
          Connect Steam
        </button>
      )}
      {linked && (
        <Toggle
          checked={!!profile.data?.steam_sync}
          onChange={(on) =>
            run(async () => {
              // Switching on takes a fresh baseline: only games bought from now on are offered.
              await updateProfile({ steam_sync: on, ...(on ? { steam_seen_appids: null } : {}) })
              await queryClient.invalidateQueries({ queryKey: ['steam-new'] })
            })
          }
          label="Ask about new Steam games"
          hint="When a game you didn’t have before shows up in your Steam library, Home asks whether to add it to On Deck."
        />
      )}
      <p className="text-xs text-faint">
        You sign in on steamcommunity.com, so On Deck never sees your Steam password. Your Steam profile’s
        Game details must be Public. Anything you change yourself (In your library or Status) is never changed by the check.
      </p>
      {message && <p className={`text-sm ${message.ok ? 'text-good' : 'text-bad'}`}>{message.text}</p>}
    </Section>
  )
}

/**
 * The Seerr paired with Jellyfin (a different one from Plex's). Signs in with its API key, which stays on the
 * server; requests are made as the Seerr user linked to your Jellyfin account when Seerr has one.
 */
function JellyfinSeerrSection() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const info = useJellyfinSeerr()
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['jellyfin-seerr', user?.id] }),
      queryClient.invalidateQueries({ queryKey: ['seerr'] }),
    ])

  async function save() {
    setBusy(true)
    setMessage(null)
    try {
      const r = await connectJellyfinSeerr(cleanUrl(url), key.trim())
      setMessage({
        ok: true,
        text: r.matched
          ? `Connected. Requests are made as ${r.seerrUser ?? 'your Seerr user'}.`
          : `Connected. No Seerr user is linked to your Jellyfin account, so requests are made as ${r.seerrUser ?? 'the API key’s owner'}.`,
      })
      setUrl('')
      setKey('')
      setEditing(false)
    } catch (err) {
      setMessage({ ok: false, text: friendlyError(err) })
    } finally {
      setBusy(false)
      await refresh()
    }
  }

  async function disconnect() {
    setMessage(null)
    try {
      await disconnectJellyfinSeerr()
    } catch (err) {
      setMessage({ ok: false, text: friendlyError(err) })
    }
    await refresh()
  }

  const connected = info.data?.configured && !editing
  return (
    <Section sub title="Seerr for Jellyfin" description="Request movies and shows that aren’t on your Jellyfin yet, from the Seerr paired with it.">
      <div className="space-y-2">
        {info.isLoading ? (
          <Loader2 className="size-4 animate-spin text-muted" />
        ) : connected ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex items-center gap-1.5 text-sm text-good">
              <Check className="size-4" /> Connected{info.data?.seerrUser ? ` as ${info.data.seerrUser}` : ''}
              {info.data?.url ? `, ${hostOf(info.data.url)}` : ''}
            </span>
            <button type="button" onClick={() => setEditing(true)} className={buttonClass}>
              Change
            </button>
            <button type="button" onClick={() => void disconnect()} className={buttonClass}>
              Disconnect
            </button>
          </div>
        ) : (
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
          >
            <input
              type="text"
              inputMode="url"
              name="jellyfin-seerr-url"
              autoComplete="off"
              aria-label="Seerr address"
              placeholder="https://requests.example.com…"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className={`${inputClass} min-w-0 flex-1`}
            />
            <input
              type="password"
              name="jellyfin-seerr-key"
              autoComplete="off"
              spellCheck={false}
              aria-label="Seerr API key"
              placeholder="API key…"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              className={`${inputClass} min-w-0 flex-1`}
            />
            <button type="submit" disabled={busy || !url.trim() || !key.trim()} className={buttonClass}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              Save &amp; test
            </button>
            {info.data?.configured && (
              <button type="button" onClick={() => setEditing(false)} className={buttonClass}>
                Cancel
              </button>
            )}
          </form>
        )}
        <p className="text-xs text-faint">
          The API key is under Seerr → Settings → General. It’s kept on On Deck’s server and never shown again. Seerr
          must be reachable over https.
        </p>
      </div>
      {message && <p className={`text-sm ${message.ok ? 'text-good' : 'text-bad'}`}>{message.text}</p>}
    </Section>
  )
}

export const hostOf = (u: string) => {
  try {
    return new URL(u).host
  } catch {
    return u
  }
}

export function PlexSection() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const plex = usePlexStatus()
  const profile = useProfile()
  const update = useUpdateProfile()
  const [linking, setLinking] = useState(false)
  const abort = useRef<AbortController | null>(null)
  // What you've typed; until you type, the box shows the saved address. (Copying the saved one in with an effect
  // would wipe your typing whenever the profile reloads, e.g. after saving another setting.)
  const [draft, setUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ on: 'plex' | 'seerr'; ok: boolean; text: string } | null>(null)
  const [editingUrl, setEditingUrl] = useState(false)
  const savedUrl = profile.data?.seerr_url ?? null
  const savedHost = savedUrl ? hostOf(savedUrl) : ''
  const url = draft ?? savedUrl ?? ''
  // Live check of the saved Seerr, so it shows Connected like Plex and Steam do.
  const seerrCheck = useQuery({
    queryKey: ['seerr-test', user?.id, savedUrl],
    enabled: !!savedUrl && !!plex.data?.linked,
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: () => testSeerr(savedUrl!),
  })

  async function disconnectSeerr() {
    setMessage(null)
    setUrl('')
    await update({ seerr_url: null })
    setMessage({ on: 'seerr', ok: true, text: 'Seerr disconnected.' })
  }

  const refreshPlex = () => queryClient.invalidateQueries({ queryKey: ['plex', user?.id] })

  async function connect() {
    setMessage(null)
    setLinking(true)
    abort.current = new AbortController()
    try {
      const result = await linkPlex(abort.current.signal)
      setMessage({ on: 'plex', ok: true, text: `Connected to Plex as ${result.username ?? 'your account'}.` })
    } catch (err) {
      if (!(err instanceof Error && err.message === 'cancelled')) setMessage({ on: 'plex', ok: false, text: friendlyError(err) })
    } finally {
      setLinking(false)
      await refreshPlex()
    }
  }

  async function disconnect() {
    setMessage(null)
    await unlinkPlex()
    await refreshPlex()
    await queryClient.invalidateQueries({ queryKey: ['seerr'] })
  }

  async function saveUrl() {
    setBusy(true)
    setMessage(null)
    const trimmed = cleanUrl(url)
    try {
      if (trimmed) {
        if (!plex.data?.linked) throw new Error('plex_not_linked')
        const result = await testSeerr(trimmed)
        queryClient.setQueryData(['seerr-test', user?.id, trimmed], result)
        await update({ seerr_url: trimmed })
        setMessage({ on: 'seerr', ok: true, text: `Connected to Seerr${result.seerrUser ? ` as ${result.seerrUser}` : ''}.` })
      } else {
        await update({ seerr_url: null })
        setMessage({ on: 'seerr', ok: true, text: 'Seerr disconnected.' })
      }
      setEditingUrl(false)
    } catch (err) {
      setMessage({ on: 'seerr', ok: false, text: friendlyError(err) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
    <Section sub title="Plex" description="See whether a movie or show is already on your Plex server.">
      <div className="space-y-2">
        {plex.isLoading ? (
          <Loader2 className="size-4 animate-spin text-muted" />
        ) : plex.data?.linked ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex items-center gap-1.5 text-sm text-good">
              <Check className="size-4" /> Connected{plex.data.username ? ` as ${plex.data.username}` : ''}
            </span>
            <Link to="/import/plex" className={primaryButtonClass}>
              Import from Plex…
            </Link>
            <button type="button" onClick={disconnect} className={buttonClass}>
              Disconnect
            </button>
          </div>
        ) : linking ? (
          <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
            <Loader2 className="size-4 animate-spin" /> Waiting for you to approve On Deck in the Plex window…
            <button type="button" onClick={() => abort.current?.abort()} className={buttonClass}>
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" onClick={connect} className={primaryButtonClass}>
            Connect Plex
          </button>
        )}
        <p className="text-xs text-faint">You sign in on plex.tv, so On Deck never sees your Plex password.</p>
      </div>
      {message?.on === 'plex' && <p className={`text-sm ${message.ok ? 'text-good' : 'text-bad'}`}>{message.text}</p>}
    </Section>

    <Section sub title="Seerr for Plex" description="Request movies and shows that aren’t on your Plex yet. Needs Plex connected.">
      <div className="space-y-2">
        {savedUrl && !editingUrl ? (
          <div className="flex flex-wrap items-center gap-3">
            {!plex.data?.linked ? (
              <span className="text-sm text-muted">Saved ({savedHost}). Connect Plex to use it.</span>
            ) : seerrCheck.isLoading ? (
              <span className="flex items-center gap-1.5 text-sm text-muted">
                <Loader2 className="size-4 animate-spin" /> Checking {savedHost}…
              </span>
            ) : seerrCheck.data?.ok ? (
              <span className="flex items-center gap-1.5 text-sm text-good">
                <Check className="size-4" /> Connected{seerrCheck.data.seerrUser ? ` as ${seerrCheck.data.seerrUser}` : ''}, {savedHost}
              </span>
            ) : (
              <span className="flex items-center gap-1.5 text-sm text-bad">
                <X className="size-4" /> {seerrCheck.error ? friendlyError(seerrCheck.error) : 'Couldn’t connect to Seerr.'}
              </span>
            )}
            <button type="button" onClick={() => setEditingUrl(true)} className={buttonClass}>
              Change
            </button>
            <button type="button" onClick={() => void disconnectSeerr()} className={buttonClass}>
              Disconnect
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              inputMode="url"
              name="seerr-url"
              autoComplete="off"
              aria-label="Seerr address"
              placeholder="https://requests.example.com…"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className={`${inputClass} min-w-0 flex-1`}
            />
            <button type="button" onClick={saveUrl} disabled={busy || profile.isLoading} className={buttonClass}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              Save &amp; test
            </button>
            {savedUrl && (
              <button
                type="button"
                onClick={() => {
                  setUrl(savedUrl)
                  setEditingUrl(false)
                }}
                className={buttonClass}
              >
                Cancel
              </button>
            )}
          </div>
        )}
        <p className="text-xs text-faint">Overseerr, Jellyseerr or Seerr. It must be reachable over https.</p>
      </div>
      {message?.on === 'seerr' && <p className={`text-sm ${message.ok ? 'text-good' : 'text-bad'}`}>{message.text}</p>}
    </Section>
    </>
  )
}

/**
 * Jellyfin: your server's address, then Quick Connect. On Deck shows a code, you enter it in Jellyfin (your
 * profile → Quick Connect), and the server signs On Deck in. No password is typed here.
 */
export function JellyfinSection() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const jf = useJellyfinStatus()
  const [url, setUrl] = useState('')
  const [pending, setPending] = useState<{ code: string; server: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['jellyfin', user?.id] }),
      queryClient.invalidateQueries({ queryKey: ['jellyfin-watch'] }),
    ])

  async function connect() {
    setMessage(null)
    setBusy(true)
    const base = cleanUrl(url)
    abort.current = new AbortController()
    try {
      const start = await startJellyfin(base)
      setPending({ code: start.code, server: start.server })
      const result = await waitForJellyfin(base, start.secret, abort.current.signal)
      setMessage({ ok: true, text: `Connected to ${result.server ?? 'Jellyfin'}${result.username ? ` as ${result.username}` : ''}.` })
      setUrl('')
      // Re-check where everything is now that there's a second server.
      void (async () => {
        const before = new Date().toISOString()
        let left = await refreshAvailability({ before })
        for (let i = 0; i < 10 && left > 0; i++) left = await refreshAvailability({ before })
        await queryClient.invalidateQueries({ queryKey: ['library', user?.id] })
      })()
    } catch (err) {
      if (!(err instanceof Error && err.message === 'cancelled')) setMessage({ ok: false, text: friendlyError(err) })
    } finally {
      setPending(null)
      setBusy(false)
      await refresh()
    }
  }

  async function disconnect() {
    setMessage(null)
    try {
      await unlinkJellyfin()
    } catch (err) {
      setMessage({ ok: false, text: friendlyError(err) })
    }
    await refresh()
  }

  return (
    <>
    <Section sub title="Jellyfin" description="See whether a movie or show is on your Jellyfin, open it there, and sync what you’ve watched.">
      <div className="space-y-2">
        {jf.isLoading ? (
          <Loader2 className="size-4 animate-spin text-muted" />
        ) : jf.data?.linked ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex items-center gap-1.5 text-sm text-good">
              <Check className="size-4" /> Connected to {jf.data.server ?? 'Jellyfin'}
              {jf.data.username ? ` as ${jf.data.username}` : ''}
              {jf.data.url ? `, ${hostOf(jf.data.url)}` : ''}
            </span>
            <Link to="/import/jellyfin" className={primaryButtonClass}>
              Import from Jellyfin…
            </Link>
            <button type="button" onClick={() => void disconnect()} className={buttonClass}>
              Disconnect
            </button>
          </div>
        ) : pending ? (
          <div className="space-y-2">
            <p className="text-sm text-fg">
              In {pending.server}, open your profile, choose <span className="font-medium">Quick Connect</span>, and enter:
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <span className="rounded-md border border-line bg-bg px-3 py-1.5 font-mono text-lg tracking-[0.2em] text-fg" aria-label={`Code ${pending.code.split('').join(' ')}`}>
                {pending.code}
              </span>
              <span className="flex items-center gap-1.5 text-sm text-muted">
                <Loader2 className="size-4 animate-spin" /> Waiting for approval…
              </span>
              <button type="button" onClick={() => abort.current?.abort()} className={buttonClass}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void connect()
            }}
          >
            <input
              type="text"
              inputMode="url"
              name="jellyfin-url"
              autoComplete="off"
              aria-label="Jellyfin address"
              placeholder="https://jellyfin.example.com…"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className={`${inputClass} min-w-0 flex-1`}
            />
            <button type="submit" disabled={busy || !url.trim()} className={primaryButtonClass}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              Connect Jellyfin
            </button>
          </form>
        )}
        <p className="text-xs text-faint">
          It must be reachable over https from outside your home network. You approve On Deck in Jellyfin with Quick
          Connect, so On Deck never sees your password.
        </p>
      </div>
      {message && <p className={`text-sm ${message.ok ? 'text-good' : 'text-bad'}`}>{message.text}</p>}
    </Section>
    {jf.data?.linked && <JellyfinSeerrSection />}
    </>
  )
}
