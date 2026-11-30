// Settings → Connections: Plex, Jellyfin (each with its own optional Seerr), Steam and GOG.
import {
  ConnectedTo,
  LoadingRow,
  RowActions,
  RowMessage,
  ServerBox,
  ServerRow,
  Toggle,
  buttonClass,
  inputClass,
  primaryButtonClass,
  quietButtonClass,
  urlInputProps,
  type Note,
} from './settingsParts'
import { useEffect, useId, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { Loader2, X } from 'lucide-react'
import { useAuth } from '../lib/auth'
import {
  friendlyError,
  linkPlex,
  connectJellyfinSeerr,
  disconnectJellyfinSeerr,
  connectEmby,
  startJellyfin,
  testSeerr,
  unlinkJellyfin,
  unlinkPlex,
  useJellyfinSeerr,
  useJellyfinStatus,
  usePlexServers,
  usePlexStatus,
  useProfile,
  useUpdateProfile,
  waitForJellyfin,
} from '../lib/integrations'
import { refreshAvailability } from '../lib/library'
import { productLabel, setJfProduct, type JfProduct } from '../lib/jfName'
import { checkSteamOwned, startSteamLogin, steamReplyParams, unlinkSteam, verifySteam } from '../lib/steam'
import { undoable } from '../lib/toast'
import { checkGogOwned, linkGog, unlinkGog } from '../lib/gog'
import clsx from 'clsx'

/** A typed server address: trims it, drops trailing slashes, and adds https:// when no scheme was typed (blank stays blank). */
function cleanUrl(raw: string): string {
  const t = raw.trim().replace(/\/+$/, '')
  if (!t || /^[a-z][a-z0-9+.-]*:\/\//i.test(t)) return t
  return `https://${t}`
}

export const hostOf = (u: string) => {
  try {
    return new URL(u).host
  } catch {
    return u
  }
}

const isCancel = (err: unknown) => err instanceof Error && err.message === 'cancelled'

/** After linking a media server: re-check where everything is, then refresh the library. */
function recheckLibrary(queryClient: QueryClient, userId: string | undefined) {
  void (async () => {
    try {
      const before = new Date().toISOString()
      let left = await refreshAvailability({ before })
      for (let i = 0; i < 10 && left > 0; i++) left = await refreshAvailability({ before })
    } finally {
      await queryClient.invalidateQueries({ queryKey: ['library', userId] })
    }
  })()
}

/** The field shows the error and gets focus when its row's last action failed. */
function useFieldError(note: Note) {
  const ref = useRef<HTMLInputElement>(null)
  const id = useId()
  const failed = !!note && !note.ok
  useEffect(() => {
    if (failed) ref.current?.focus()
  }, [failed, note])
  return { ref, msgId: id, fieldProps: { 'aria-invalid': failed || undefined, 'aria-describedby': failed ? id : undefined } }
}

// ─── Steam ─────────────────────────────────────────────────────────────────

export function SteamSection() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const profile = useProfile()
  const updateProfile = useUpdateProfile()
  const location = useLocation()
  const navigate = useNavigate()
  const [verifying, setVerifying] = useState(false)
  const [checking, setChecking] = useState(false)
  const [gone, setGone] = useState(false)
  const [note, setNote] = useState<Note>(null)
  const [libraryNote, setLibraryNote] = useState<Note>(null)
  const handled = useRef(false)

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['profile', user?.id] }),
      queryClient.invalidateQueries({ queryKey: ['library', user?.id] }),
    ])

  async function checkLibrary() {
    setChecking(true)
    setLibraryNote(null)
    try {
      const r = await checkSteamOwned()
      await refresh()
      setLibraryNote(
        r.private
          ? { ok: false, text: 'Your Steam game details are private. Set them to Public in Steam’s privacy settings.' }
          : {
              ok: true,
              text:
                [
                  r.newlyOwned ? `${r.newlyOwned} newly owned.` : '',
                  r.newlyStarted ? `${r.newlyStarted} moved to In progress.` : '',
                ]
                  .filter(Boolean)
                  .join(' ') || 'Nothing new.',
            },
      )
    } catch (err) {
      setLibraryNote({ ok: false, text: friendlyError(err) })
    } finally {
      setChecking(false)
    }
  }

  // Returning from Steam's sign-in page: verify the reply on the server, then tidy the URL.
  useEffect(() => {
    const params = steamReplyParams(location.search)
    if (!params || handled.current) return
    handled.current = true
    navigate('/settings', { replace: true })
    setVerifying(true)
    verifySteam(params)
      .then(async () => {
        await refresh()
        await checkLibrary()
      })
      .catch((err) => setNote({ ok: false, text: friendlyError(err) }))
      .finally(() => setVerifying(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search])

  function disconnect() {
    setNote(null)
    setLibraryNote(null)
    undoable({
      message: 'Disconnected Steam',
      failMessage: 'Couldn’t disconnect Steam. Try again.',
      hide: () => setGone(true),
      restore: () => setGone(false),
      commit: async () => {
        await unlinkSteam()
        await refresh()
        setGone(false)
      },
    })
  }

  const linked = !!profile.data?.steam_id && !gone
  return (
    <ServerBox id="steam" title="Steam" description="Mark the games you own and move ones you’ve played to In progress.">
      <ServerRow label="Account">
        {profile.isLoading ? (
          <LoadingRow label="Loading Steam" />
        ) : linked ? (
          <>
            <ConnectedTo name={profile.data?.steam_name ?? profile.data?.steam_id ?? 'Steam'} />
            <RowActions>
              <Link to="/import/steam" className={primaryButtonClass}>
                Import from Steam…
              </Link>
              <button type="button" onClick={disconnect} aria-label="Disconnect Steam" className={quietButtonClass}>
                Disconnect
              </button>
            </RowActions>
          </>
        ) : verifying ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted sm:min-h-9">
            <Loader2 className="size-4 animate-spin" /> Verifying with Steam…
          </p>
        ) : (
          <>
            <button type="button" onClick={startSteamLogin} className={primaryButtonClass}>
              Connect Steam
            </button>
            <p className="text-xs text-faint">Your Steam profile’s game details must be set to Public.</p>
          </>
        )}
        <RowMessage note={note} />
      </ServerRow>
      {linked && (
        <ServerRow label="Library">
          <RowActions>
            <button type="button" onClick={() => void checkLibrary()} disabled={checking} className={buttonClass}>
              {checking && <Loader2 className="size-4 animate-spin" />}
              Check library now
            </button>
          </RowActions>
          <RowMessage note={libraryNote} />
        </ServerRow>
      )}
      {linked && (
        <ServerRow label="New games">
          <div className="sm:pt-2">
            <Toggle
              checked={!!profile.data?.steam_sync}
              onChange={async (on) => {
                setNote(null)
                try {
                  // Switching on takes a fresh baseline: only games bought from now on are offered.
                  await updateProfile({ steam_sync: on, ...(on ? { steam_seen_appids: null } : {}) })
                  await queryClient.invalidateQueries({ queryKey: ['steam-new'] })
                } catch (err) {
                  setNote({ ok: false, text: friendlyError(err) })
                }
              }}
              label="Suggest your new Steam games on Home"
            />
          </div>
        </ServerRow>
      )}
    </ServerBox>
  )
}

// ─── GOG ───────────────────────────────────────────────────────────────────

/**
 * GOG has no sign-in for other apps, so this links a public GOG profile by username: its game list gives ownership,
 * play time (time played through GOG Galaxy) and last played.
 */
export function GogSection() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const profile = useProfile()
  const updateProfile = useUpdateProfile()
  const [username, setUsername] = useState('')
  const [linking, setLinking] = useState(false)
  const [checking, setChecking] = useState(false)
  const [gone, setGone] = useState(false)
  const [note, setNote] = useState<Note>(null)
  const [libraryNote, setLibraryNote] = useState<Note>(null)
  const field = useFieldError(note)

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['profile', user?.id] }),
      queryClient.invalidateQueries({ queryKey: ['library', user?.id] }),
    ])

  async function checkLibrary() {
    setChecking(true)
    setLibraryNote(null)
    try {
      const r = await checkGogOwned()
      await refresh()
      setLibraryNote(
        r.private
          ? { ok: false, text: 'Your GOG profile is private. In GOG’s privacy settings, let everyone see your profile.' }
          : {
              ok: true,
              text:
                [
                  r.newlyOwned ? `${r.newlyOwned} newly owned.` : '',
                  r.newlyStarted ? `${r.newlyStarted} moved to In progress.` : '',
                ]
                  .filter(Boolean)
                  .join(' ') || 'Nothing new.',
            },
      )
    } catch (err) {
      setLibraryNote({ ok: false, text: friendlyError(err) })
    } finally {
      setChecking(false)
    }
  }

  async function connect(e: React.FormEvent) {
    e.preventDefault()
    if (!username.trim()) return
    setLinking(true)
    setNote(null)
    try {
      const r = await linkGog(username)
      setUsername('')
      setGone(false)
      await refresh()
      setNote({ ok: true, text: `Found ${r.games} game${r.games === 1 ? '' : 's'} on your GOG profile.` })
      await checkLibrary()
    } catch (err) {
      setNote({ ok: false, text: friendlyError(err) })
    } finally {
      setLinking(false)
    }
  }

  function disconnect() {
    setNote(null)
    setLibraryNote(null)
    undoable({
      message: 'Disconnected GOG',
      failMessage: 'Couldn’t disconnect GOG. Try again.',
      hide: () => setGone(true),
      restore: () => setGone(false),
      commit: async () => {
        await unlinkGog()
        await refresh()
        setGone(false)
      },
    })
  }

  const linked = !!profile.data?.gog_username && !gone
  return (
    <ServerBox id="gog" title="GOG" description="Mark the games you own on GOG and pick up their play time from GOG Galaxy.">
      <ServerRow label="Profile">
        {profile.isLoading ? (
          <LoadingRow label="Loading GOG" />
        ) : linked ? (
          <>
            <ConnectedTo name={profile.data!.gog_username!} />
            <RowActions>
              <Link to="/import/gog" className={primaryButtonClass}>
                Import from GOG…
              </Link>
              <button type="button" onClick={disconnect} aria-label="Disconnect GOG" className={quietButtonClass}>
                Disconnect
              </button>
            </RowActions>
          </>
        ) : (
          <form onSubmit={(e) => void connect(e)} className="space-y-2">
            <div className="flex flex-wrap gap-2">
              <input
                ref={field.ref}
                {...field.fieldProps}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="GOG username"
                aria-label="GOG username"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                className={clsx(inputClass, 'min-w-0 flex-1 basis-48')}
              />
              <button type="submit" disabled={linking || !username.trim()} className={primaryButtonClass}>
                {linking && <Loader2 className="size-4 animate-spin" />}
                Connect GOG
              </button>
            </div>
            <p className="text-xs text-faint">
              GOG has no sign-in for other apps, so On Deck reads your public profile. In GOG’s privacy settings, let everyone see
              your profile. Play time counts only games started through GOG Galaxy.
            </p>
          </form>
        )}
        <RowMessage note={note} id={field.msgId} />
      </ServerRow>
      {linked && (
        <ServerRow label="Library">
          <RowActions>
            <button type="button" onClick={() => void checkLibrary()} disabled={checking} className={buttonClass}>
              {checking && <Loader2 className="size-4 animate-spin" />}
              Check library now
            </button>
          </RowActions>
          <RowMessage note={libraryNote} />
        </ServerRow>
      )}
      {linked && (
        <ServerRow label="New games">
          <div className="sm:pt-2">
            <Toggle
              checked={!!profile.data?.gog_sync}
              onChange={async (on) => {
                setNote(null)
                try {
                  // Switching on takes a fresh baseline: only games bought from now on are offered.
                  await updateProfile({ gog_sync: on, ...(on ? { gog_seen_ids: null } : {}) })
                  await queryClient.invalidateQueries({ queryKey: ['gog-new'] })
                } catch (err) {
                  setNote({ ok: false, text: friendlyError(err) })
                }
              }}
              label="Suggest your new GOG games on Home"
            />
          </div>
        </ServerRow>
      )}
    </ServerBox>
  )
}

// ─── Plex ──────────────────────────────────────────────────────────────────

/** "TulosNAS", "TulosNAS and Basement", or a shared server's name when you own none. */
function plexServerLabel(servers: { name: string; owned: boolean }[] | undefined): string {
  if (!servers?.length) return 'Plex'
  const owned = servers.filter((x) => x.owned).map((x) => x.name)
  const names = owned.length ? owned : servers.map((x) => x.name)
  return names.length <= 2 ? names.join(' and ') : `${names[0]} and ${names.length - 1} more`
}

function plexDetails(username: string | null, servers: { name: string; owned: boolean }[] | undefined): string | undefined {
  const shared = servers?.some((x) => x.owned) ? servers.filter((x) => !x.owned).length : 0
  const parts = [username ? `as ${username}` : '', shared ? `plus ${shared} shared server${shared === 1 ? '' : 's'}` : '']
  return parts.filter(Boolean).join(' · ') || undefined
}

export function PlexSection() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const plex = usePlexStatus()
  const [gone, setGone] = useState(false)
  const plexLinked = !!plex.data?.linked && !gone
  const servers = usePlexServers(plexLinked)
  const [linking, setLinking] = useState(false)
  const [note, setNote] = useState<Note>(null)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])

  async function connect() {
    setNote(null)
    setLinking(true)
    abort.current = new AbortController()
    try {
      await linkPlex(abort.current.signal)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['plex', user?.id] }),
        queryClient.invalidateQueries({ queryKey: ['plex-servers'] }),
        queryClient.invalidateQueries({ queryKey: ['seerr'] }),
        queryClient.invalidateQueries({ queryKey: ['seerr-test'] }),
      ])
      recheckLibrary(queryClient, user?.id)
    } catch (err) {
      if (!isCancel(err)) setNote({ ok: false, text: friendlyError(err) })
    } finally {
      setLinking(false)
    }
  }

  function disconnect() {
    setNote(null)
    undoable({
      message: 'Disconnected Plex',
      failMessage: 'Couldn’t disconnect Plex. Try again.',
      hide: () => setGone(true),
      restore: () => setGone(false),
      commit: async () => {
        await unlinkPlex()
        // Watch progress and Seerr answers cached from Plex no longer apply.
        queryClient.removeQueries({ queryKey: ['plex-watch'] })
        queryClient.removeQueries({ queryKey: ['seerr-test'] })
        queryClient.removeQueries({ queryKey: ['plex-servers'] })
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['plex', user?.id] }),
          queryClient.invalidateQueries({ queryKey: ['seerr'] }),
          queryClient.invalidateQueries({ queryKey: ['library', user?.id] }),
        ])
        setGone(false)
      },
    })
  }

  return (
    <ServerBox id="plex" title="Plex" description="See what’s on your Plex, sync what you’ve watched, and request what isn’t there.">
      <ServerRow label="Server">
        {plex.isLoading || (plexLinked && servers.isLoading) ? (
          <LoadingRow label="Loading Plex" />
        ) : plexLinked ? (
          <>
            <ConnectedTo name={plexServerLabel(servers.data?.servers)} details={plexDetails(plex.data?.username ?? null, servers.data?.servers)} />
            <RowActions>
              <Link to="/import/plex" className={primaryButtonClass}>
                Import from Plex…
              </Link>
              <button type="button" onClick={disconnect} aria-label="Disconnect Plex" className={quietButtonClass}>
                Disconnect
              </button>
            </RowActions>
          </>
        ) : linking ? (
          <div role="status" className="space-y-2">
            <p className="flex items-center gap-2 text-sm text-muted sm:min-h-9">
              <Loader2 className="size-4 shrink-0 animate-spin" />
              <span>Approve On Deck in the Plex window…</span>
            </p>
            {/* Focus moves here: the Connect button that had it is gone. */}
            <button type="button" autoFocus onClick={() => abort.current?.abort()} className={buttonClass}>
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => void connect()} className={primaryButtonClass}>
            Connect Plex
          </button>
        )}
        <RowMessage note={note} />
      </ServerRow>
      <PlexSeerrRow plexLinked={plexLinked} />
    </ServerBox>
  )
}

/** The Seerr paired with Plex. Signs in with the Plex account, so only its address is needed. */
function PlexSeerrRow({ plexLinked }: { plexLinked: boolean }) {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const profile = useProfile()
  const update = useUpdateProfile()
  const [url, setUrl] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [gone, setGone] = useState(false)
  const [note, setNote] = useState<Note>(null)
  const field = useFieldError(note)
  const savedUrl = gone ? null : (profile.data?.seerr_url ?? null)
  const savedHost = savedUrl ? hostOf(savedUrl) : ''
  // Live check of the saved Seerr, so it shows Connected like the servers do.
  const check = useQuery({
    queryKey: ['seerr-test', user?.id, savedUrl],
    enabled: !!savedUrl && plexLinked,
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: () => testSeerr(savedUrl!),
  })

  async function save() {
    const next = cleanUrl(url)
    if (!next) return
    setBusy(true)
    setNote(null)
    try {
      const result = await testSeerr(next)
      queryClient.setQueryData(['seerr-test', user?.id, next], result)
      await update({ seerr_url: next })
      setUrl('')
      setEditing(false)
    } catch (err) {
      setNote({ ok: false, text: friendlyError(err) })
    } finally {
      setBusy(false)
    }
  }

  function disconnect() {
    setNote(null)
    undoable({
      message: 'Disconnected Seerr for Plex',
      failMessage: 'Couldn’t disconnect Seerr. Try again.',
      hide: () => setGone(true),
      restore: () => setGone(false),
      commit: async () => {
        await update({ seerr_url: null })
        queryClient.removeQueries({ queryKey: ['seerr-test'] })
        setGone(false)
      },
    })
  }

  if (!plexLinked && !savedUrl) return <ServerRow label="Requests" note="Seerr · optional" off="Connect Plex first." />
  return (
    <ServerRow label="Requests" note="Seerr · optional">
      {profile.isLoading ? (
        <LoadingRow label="Loading Seerr" />
      ) : savedUrl && !editing ? (
        <>
          {!plexLinked ? (
            <p className="text-sm text-muted sm:min-h-9 sm:pt-2">Saved ({savedHost}). Connect Plex to use it.</p>
          ) : check.isLoading ? (
            <LoadingRow label={`Checking ${savedHost}`} />
          ) : check.data?.ok ? (
            <ConnectedTo name={savedHost} details={check.data.seerrUser ? `requests as ${check.data.seerrUser}` : undefined} />
          ) : (
            <p role="alert" className="flex items-start gap-1.5 text-sm text-bad sm:min-h-9 sm:pt-2">
              <X className="mt-0.5 size-4 shrink-0" /> {savedHost}: {check.error ? friendlyError(check.error) : 'couldn’t connect.'}
            </p>
          )}
          <RowActions>
            <button type="button" onClick={() => setEditing(true)} aria-label="Change Seerr address for Plex" className={buttonClass}>
              Change
            </button>
            <button type="button" onClick={disconnect} aria-label="Disconnect Seerr for Plex" className={quietButtonClass}>
              Disconnect
            </button>
          </RowActions>
        </>
      ) : (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <input
            {...urlInputProps}
            {...field.fieldProps}
            ref={field.ref}
            name="seerr-url"
            aria-label="Seerr address"
            placeholder={savedHost || 'requests.example.com'}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className={`${inputClass} min-w-0 flex-[1_1_100%] sm:flex-[1_1_12rem]`}
          />
          <button type="submit" disabled={busy || !url.trim()} className={buttonClass}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            Connect Seerr
          </button>
          {savedUrl && (
            <button type="button" onClick={() => setEditing(false)} className={quietButtonClass}>
              Cancel
            </button>
          )}
        </form>
      )}
      <RowMessage id={field.msgId} note={note} />
      {!savedUrl && <p className="text-xs text-faint">Signs in with your Plex account, so no API key is needed.</p>}
    </ServerRow>
  )
}

// ─── Jellyfin and Emby ─────────────────────────────────────────────────────
// They share one connection (Jellyfin began as a fork of Emby), so a user links one or the other. Each gets its
// own box; the one that isn't linked says so while the other is.

/**
 * Jellyfin: the server's address, then Quick Connect. On Deck shows a code, you enter it in Jellyfin (your
 * profile → Quick Connect), and the server signs On Deck in. No password is typed here.
 */
export function JellyfinSection() {
  return <MediaServerSection product="jellyfin" />
}

/** Emby has no Quick Connect: address, username and password. The server keeps only the token Emby returns. */
export function EmbySection() {
  return <MediaServerSection product="emby" />
}

function MediaServerSection({ product }: { product: JfProduct }) {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const jf = useJellyfinStatus()
  const name = productLabel(product)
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
  /** The other one is linked: this box can't be used until it's disconnected. */
  const otherLinked = anyLinked && linkedProduct !== product

  async function linkedNow() {
    setUrl('')
    setUsername('')
    setPassword('')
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

  return (
    <ServerBox id={product} title={name} description={`See what’s on your ${name}, sync what you’ve watched, and request what isn’t there.`}>
      <ServerRow label="Server" off={otherLinked ? `You’re connected to ${productLabel(linkedProduct)}. On Deck links one of Jellyfin or Emby at a time.` : undefined}>
        {jf.isLoading ? (
          <LoadingRow label={`Loading ${name}`} />
        ) : linked ? (
          <>
            <ConnectedTo
              name={jf.data?.server ?? name}
              details={[jf.data?.username ? `as ${jf.data.username}` : '', jf.data?.url ? hostOf(jf.data.url) : ''].filter(Boolean).join(' · ') || undefined}
            />
            <RowActions>
              <Link to="/import/jellyfin" className={primaryButtonClass}>
                Import from {name}…
              </Link>
              <button type="button" onClick={disconnect} aria-label={`Disconnect ${name}`} className={quietButtonClass}>
                Disconnect
              </button>
            </RowActions>
          </>
        ) : pending ? (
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
              onSubmit={(e) => {
                e.preventDefault()
                void connect()
              }}
            >
              <input
                {...urlInputProps}
                {...field.fieldProps}
                ref={field.ref}
                name={`${product}-url`}
                aria-label={`${name} address`}
                placeholder={`${product}.example.com`}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className={`${inputClass} min-w-0 flex-[1_1_100%] ${product === 'emby' ? '' : 'sm:flex-[1_1_12rem]'}`}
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
                Connect {name}
              </button>
            </form>
            <p className="text-xs text-faint">
              {product === 'emby'
                ? 'Needs a public https address. Your password goes to your Emby once; On Deck keeps only the sign-in Emby returns.'
                : 'Needs a public https address, with Quick Connect turned on in Jellyfin.'}
            </p>
          </>
        )}
        <RowMessage id={field.msgId} note={note} />
      </ServerRow>
      {otherLinked ? (
        <ServerRow label="Requests" note="Seerr · optional" off={`Connect ${name} first.`} />
      ) : (
        <JellyfinSeerrRow serverLinked={linked} name={name} />
      )}
    </ServerBox>
  )
}

/**
 * The Seerr paired with Jellyfin (a different one from Plex's). Signs in with its API key, which stays on the
 * server; requests are made as the Seerr user linked to your Jellyfin account when Seerr has one.
 */
function JellyfinSeerrRow({ serverLinked, name }: { serverLinked: boolean; name: string }) {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const info = useJellyfinSeerr()
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
  const [editing, setEditing] = useState(false)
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
      if (!r.matched) setNote({ ok: true, text: `No Seerr user is linked to your ${name} account, so requests go in as ${r.seerrUser ?? 'the key’s owner'}.` })
      setUrl('')
      setKey('')
      setEditing(false)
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

  if (!serverLinked && !configured && !info.isLoading) return <ServerRow label="Requests" note="Seerr · optional" off={`Connect ${name} first.`} />
  return (
    <ServerRow label="Requests" note="Seerr · optional">
      {info.isLoading ? (
        <LoadingRow label="Loading Seerr" />
      ) : configured && !editing ? (
        <>
          <ConnectedTo
            name={info.data?.url ? hostOf(info.data.url) : 'Seerr'}
            details={info.data?.seerrUser ? `requests as ${info.data.seerrUser}` : undefined}
          />
          <RowActions>
            <button type="button" onClick={() => setEditing(true)} aria-label={`Change Seerr for ${name}`} className={buttonClass}>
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
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
          >
            <input
              {...urlInputProps}
              {...field.fieldProps}
              ref={field.ref}
              name="jellyfin-seerr-url"
              aria-label="Seerr address"
              placeholder={info.data?.url ? hostOf(info.data.url) : 'requests.example.com'}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className={`${inputClass} min-w-0 flex-[1_1_100%] sm:flex-[2_1_12rem]`}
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
              className={`${inputClass} min-w-0 flex-[1_1_100%] sm:flex-[1_1_8rem]`}
            />
            <button type="submit" disabled={busy || !url.trim() || !key.trim()} className={buttonClass}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              Connect Seerr
            </button>
            {info.data?.configured && (
              <button type="button" onClick={() => setEditing(false)} className={quietButtonClass}>
                Cancel
              </button>
            )}
          </form>
          <p className="text-xs text-faint">Find the API key in Seerr → Settings → General. It’s stored on On Deck’s server only.</p>
        </>
      )}
      <RowMessage id={field.msgId} note={note} />
    </ServerRow>
  )
}
