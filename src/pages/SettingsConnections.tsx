// Settings → Connections: Plex, Jellyfin or Emby (each with its own optional Seerr), Steam and GOG.
import {
  RowActions,
  RowMessage,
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
import { FileUp, Loader2, X } from 'lucide-react'
import { SERVICES, type FileService } from '../lib/fileImport'
import type { MediaType } from '../types'
import { guideLink } from '../components/GuideReturn'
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
import { refreshAvailability } from '../lib/titleSources'
import { productLabel, setJfProduct, type JfProduct } from '../lib/jfName'
import { checkSteamOwned, startSteamLogin, steamReplyParams, unlinkSteam, verifySteam } from '../lib/steam'
import { undoable } from '../lib/toast'
import { checkGogOwned, linkGog, unlinkGog } from '../lib/gog'
import clsx from 'clsx'
import {
  Breakable,
  ConnectionGroup,
  ConnectionItem,
  ConnectionsFold,
  Connected,
  ConnectedSkeleton,
  Part,
  useFold,
  type ItemState,
} from './connectionShell'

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

/** Every connection, in two groups. One item is open at a time. */
export function Connections() {
  return (
    <ConnectionsFold>
      <div className="space-y-5">
        <ConnectionGroup title="Media">
          <PlexSection />
          <MediaServerSection product="jellyfin" />
          <MediaServerSection product="emby" />
        </ConnectionGroup>
        <ConnectionGroup title="Games">
          <SteamSection />
          <GogSection />
        </ConnectionGroup>
        <HistoryFiles />
      </div>
    </ConnectionsFold>
  )
}

/**
 * The setup guide's Bring your library (docs/ONBOARDING-USER.md, step 3): the same items as here, only the ones that
 * fit what the person tracks. Imports opened from it come back to the guide.
 */
export function GuideConnections({ types }: { types: MediaType[] }) {
  const watch = types.includes('movie') || types.includes('tv')
  const games = types.includes('game')
  const files = (Object.keys(SERVICES) as FileService[]).filter((s) =>
    SERVICES[s].books ? types.includes('book') : s === 'letterboxd' ? types.includes('movie') : watch,
  )
  return (
    <ConnectionsFold>
      <div className="space-y-5">
        {watch && (
          <ConnectionGroup title="Media servers">
            <PlexSection />
            <MediaServerSection product="jellyfin" />
            <MediaServerSection product="emby" />
          </ConnectionGroup>
        )}
        {games && (
          <ConnectionGroup title="Games">
            <SteamSection />
            <GogSection />
          </ConnectionGroup>
        )}
        {files.length > 0 && <HistoryFiles only={files} fromGuide />}
      </div>
    </ConnectionsFold>
  )
}

/** Export files from other trackers: each opens the import page, where the file is chosen and checked. */
function HistoryFiles({ only, fromGuide = false }: { only?: FileService[]; fromGuide?: boolean }) {
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-muted">Bring your history</h3>
      <div className="max-w-2xl divide-y divide-line rounded-lg border border-line bg-surface">
        <p className="px-4 py-3 text-sm text-muted">
          Moving from another tracker? Bring what you’ve watched and read, with dates and ratings. You check everything before it’s added.
        </p>
        {(only ?? (Object.keys(SERVICES) as FileService[])).map((s) => (
          <div key={s} className="flex items-center gap-4 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-fg">{SERVICES[s].name}</p>
              <p className="text-xs text-muted">{SERVICES[s].what}</p>
            </div>
            <Link to={guideLink(`/import-file/${s}`, fromGuide)} className={buttonClass}>
              <FileUp className="size-4" /> Import
            </Link>
          </div>
        ))}
      </div>
    </div>
  )
}

/** Disconnect on its own (no Change beside it): lined up with the panel's edge. */
const loneQuiet = clsx(quietButtonClass, '-ml-2')

/** Library check result: "2 newly owned. 1 moved to In progress." */
function libraryResult(r: { private?: boolean; newlyOwned?: number; newlyStarted?: number }, privateText: string): Note {
  if (r.private) return { ok: false, text: privateText }
  return {
    ok: true,
    text:
      [r.newlyOwned ? `${r.newlyOwned} newly owned.` : '', r.newlyStarted ? `${r.newlyStarted} moved to In progress.` : '']
        .filter(Boolean)
        .join(' ') || 'Nothing new.',
  }
}

/** Library and New games parts, shared by Steam and GOG. */
function GameParts({
  store,
  checking,
  onCheck,
  libraryNote,
  sync,
  onSync,
}: {
  store: string
  checking: boolean
  onCheck: () => void
  libraryNote: Note
  sync: boolean
  onSync: (on: boolean) => void
}) {
  return (
    <>
      <Part label="Library">
        <RowActions>
          <button type="button" onClick={onCheck} disabled={checking} className={buttonClass}>
            {checking && <Loader2 className="size-4 animate-spin" />}
            Check library now
          </button>
        </RowActions>
        <RowMessage note={libraryNote} />
      </Part>
      <Part label="New games">
        <Toggle checked={sync} onChange={onSync} label={`Suggest your new ${store} games on Home`} />
      </Part>
    </>
  )
}

// ─── Steam ─────────────────────────────────────────────────────────────────

function SteamSection() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const profile = useProfile()
  const updateProfile = useUpdateProfile()
  const fold = useFold()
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
      setLibraryNote(libraryResult(r, 'Your Steam game details are private. Set them to Public in Steam’s privacy settings.'))
    } catch (err) {
      setLibraryNote({ ok: false, text: friendlyError(err) })
    } finally {
      setChecking(false)
    }
  }

  // Returning from Steam's sign-in page: open Steam, verify the reply on the server, then tidy the URL.
  useEffect(() => {
    const params = steamReplyParams(location.search)
    if (!params || handled.current) return
    handled.current = true
    navigate(location.pathname, { replace: true })
    fold.openItem('steam')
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
    fold.close('steam')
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
  const name = profile.data?.steam_name ?? profile.data?.steam_id ?? 'Steam'
  const state: ItemState = profile.isLoading
    ? { kind: 'loading' }
    : linked
      ? { kind: 'connected', to: name, synced: profile.data?.steam_synced_at ?? null, importTo: '/import/steam' }
      : { kind: 'setup' }
  return (
    <ConnectionItem
      id="steam"
      name="Steam"
      tagline="Games and play time"
      blurb="Mark the games you own and move ones you’ve played to In progress."
      state={state}
    >
      {linked ? (
        <>
          <Part label="Account">
            <Connected to={name} />
            <RowActions>
              <button type="button" onClick={disconnect} aria-label="Disconnect Steam" className={loneQuiet}>
                Disconnect
              </button>
            </RowActions>
            <RowMessage note={note} />
          </Part>
          <GameParts
            store="Steam"
            checking={checking}
            onCheck={() => void checkLibrary()}
            libraryNote={libraryNote}
            sync={!!profile.data?.steam_sync}
            onSync={async (on) => {
              setNote(null)
              try {
                // Switching on takes a fresh baseline: only games bought from now on are offered.
                await updateProfile({ steam_sync: on, ...(on ? { steam_seen_appids: null } : {}) })
                await queryClient.invalidateQueries({ queryKey: ['steam-new'] })
              } catch (err) {
                setNote({ ok: false, text: friendlyError(err) })
              }
            }}
          />
        </>
      ) : (
        <div className="space-y-2">
          {verifying ? (
            <p role="status" className="flex items-center gap-2 text-sm text-muted">
              <Loader2 className="size-4 animate-spin" /> Verifying with Steam…
            </p>
          ) : (
            <>
              <button type="button" data-setup-focus onClick={startSteamLogin} className={primaryButtonClass}>
                Connect Steam
              </button>
              <p className="text-xs text-faint">Your Steam profile’s game details must be set to Public.</p>
            </>
          )}
          <RowMessage note={note} />
        </div>
      )}
    </ConnectionItem>
  )
}

// ─── GOG ───────────────────────────────────────────────────────────────────

/**
 * GOG has no sign-in for other apps, so this links a public GOG profile by username: its game list gives ownership,
 * play time (time played through GOG Galaxy) and last played.
 */
function GogSection() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const profile = useProfile()
  const updateProfile = useUpdateProfile()
  const fold = useFold()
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
      setLibraryNote(libraryResult(r, 'Your GOG profile is private. In GOG’s privacy settings, let everyone see your profile.'))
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
    fold.close('gog')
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
  const state: ItemState = profile.isLoading
    ? { kind: 'loading' }
    : linked
      ? { kind: 'connected', to: profile.data!.gog_username!, synced: profile.data?.gog_synced_at ?? null, importTo: '/import/gog' }
      : { kind: 'setup' }
  return (
    <ConnectionItem
      id="gog"
      name="GOG"
      tagline="Games and play time"
      blurb="Mark the games you own on GOG and pick up their play time from GOG Galaxy."
      state={state}
    >
      {linked ? (
        <>
          <Part label="Profile">
            <Connected to={profile.data!.gog_username!} />
            <RowActions>
              <button type="button" onClick={disconnect} aria-label="Disconnect GOG" className={loneQuiet}>
                Disconnect
              </button>
            </RowActions>
            <RowMessage note={note} id={field.msgId} />
          </Part>
          <GameParts
            store="GOG"
            checking={checking}
            onCheck={() => void checkLibrary()}
            libraryNote={libraryNote}
            sync={!!profile.data?.gog_sync}
            onSync={async (on) => {
              setNote(null)
              try {
                // Switching on takes a fresh baseline: only games bought from now on are offered.
                await updateProfile({ gog_sync: on, ...(on ? { gog_seen_ids: null } : {}) })
                await queryClient.invalidateQueries({ queryKey: ['gog-new'] })
              } catch (err) {
                setNote({ ok: false, text: friendlyError(err) })
              }
            }}
          />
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
            GOG has no sign-in for other apps, so On Deck reads your public profile. In GOG’s privacy settings, let everyone see your
            profile. Play time counts only games started through GOG Galaxy.
          </p>
          <RowMessage note={note} id={field.msgId} />
        </form>
      )}
    </ConnectionItem>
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

function PlexSection() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const fold = useFold()
  const profile = useProfile()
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
    fold.close('plex')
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

  const serverName = plexServerLabel(servers.data?.servers)
  const details = plexDetails(plex.data?.username ?? null, servers.data?.servers)
  const state: ItemState =
    plex.isLoading || (plexLinked && servers.isLoading)
      ? { kind: 'loading' }
      : plexLinked
        ? { kind: 'connected', to: serverName, line: details, synced: profile.data?.plex_synced_at ?? null, importTo: '/import/plex' }
        : { kind: 'setup' }
  return (
    <ConnectionItem
      id="plex"
      name="Plex"
      tagline="Your Plex library"
      blurb="See what’s on your Plex, sync what you’ve watched, and request what isn’t there."
      state={state}
    >
      {plexLinked ? (
        <Part label="Server">
          <Connected to={serverName} line={details} />
          <RowActions>
            <button type="button" onClick={disconnect} aria-label="Disconnect Plex" className={loneQuiet}>
              Disconnect
            </button>
          </RowActions>
          <RowMessage note={note} />
        </Part>
      ) : (
        <div className="space-y-2">
          {linking ? (
            <div role="status" className="space-y-2">
              <p className="flex items-center gap-2 text-sm text-muted">
                <Loader2 className="size-4 shrink-0 animate-spin" />
                <span>Approve On Deck in the Plex window…</span>
              </p>
              {/* Focus moves here: the Connect button that had it is gone. */}
              <button type="button" autoFocus onClick={() => abort.current?.abort()} className={buttonClass}>
                Cancel
              </button>
            </div>
          ) : (
            <button type="button" data-setup-focus onClick={() => void connect()} className={primaryButtonClass}>
              Connect Plex
            </button>
          )}
          <RowMessage note={note} />
        </div>
      )}
      <PlexSeerrPart plexLinked={plexLinked} />
    </ConnectionItem>
  )
}

/** Change opens the address in place; Cancel or Escape puts focus back on Change. */
function useChangeAddress() {
  const [editing, setEditing] = useState(false)
  const changeRef = useRef<HTMLButtonElement>(null)
  const stop = () => {
    setEditing(false)
    requestAnimationFrame(() => changeRef.current?.focus())
  }
  return {
    editing,
    start: () => setEditing(true),
    stop,
    done: () => setEditing(false),
    changeRef,
    /** On the form: Escape cancels the change only; the item stays open. */
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        e.preventDefault()
        stop()
      }
    },
  }
}

/** The Seerr paired with Plex. Signs in with the Plex account, so only its address is needed. */
function PlexSeerrPart({ plexLinked }: { plexLinked: boolean }) {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const profile = useProfile()
  const update = useUpdateProfile()
  const change = useChangeAddress()
  const [url, setUrl] = useState('')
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
      change.done()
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

  // Before Plex is linked, the setup panel stays about Plex (unless a Seerr address is already saved).
  if (!plexLinked && !savedUrl) return null
  return (
    <Part label="Requests" note="Seerr, optional">
      {profile.isLoading ? (
        <ConnectedSkeleton label="Loading Seerr" />
      ) : savedUrl && !change.editing ? (
        <>
          {!plexLinked ? (
            <p className="text-sm text-muted">
              Saved (<Breakable text={savedHost} />
              ). Connect Plex to use it.
            </p>
          ) : check.isLoading ? (
            <ConnectedSkeleton label={`Checking ${savedHost}`} />
          ) : check.data?.ok ? (
            <Connected to={savedHost} line={check.data.seerrUser ? `requests as ${check.data.seerrUser}` : undefined} />
          ) : (
            <p role="alert" className="flex items-start gap-1.5 text-sm text-bad">
              <X className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0">
                <Breakable text={savedHost} />: {check.error ? friendlyError(check.error) : 'couldn’t connect.'}
              </span>
            </p>
          )}
          <RowActions>
            <button
              ref={change.changeRef}
              type="button"
              onClick={change.start}
              aria-label="Change Seerr address for Plex"
              className={buttonClass}
            >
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
          onKeyDown={savedUrl ? change.onKeyDown : undefined}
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
            name="seerr-url"
            aria-label="Seerr address"
            placeholder={savedHost || 'requests.example.com'}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className={`${inputClass} min-w-0 flex-[1_1_100%]`}
          />
          <button type="submit" disabled={busy || !url.trim()} className={buttonClass}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            Connect Seerr
          </button>
          {savedUrl && (
            <button type="button" onClick={change.stop} className={quietButtonClass}>
              Cancel
            </button>
          )}
        </form>
      )}
      <RowMessage id={field.msgId} note={note} />
      {!savedUrl && <p className="text-xs text-faint">Signs in with your Plex account, so no API key is needed.</p>}
    </Part>
  )
}

// ─── Jellyfin and Emby ─────────────────────────────────────────────────────
// They share one connection (Jellyfin began as a fork of Emby), so a user links one or the other. Each gets its
// own item; while one is linked, the other says "Disconnect Jellyfin to set up Emby" (or the other way round).

/**
 * Jellyfin: the server's address, then Quick Connect. On Deck shows a code, you enter it in Jellyfin (your
 * profile → Quick Connect), and the server signs On Deck in. No password is typed here.
 * Emby has no Quick Connect: address, username and password. The server keeps only the token Emby returns.
 */
function MediaServerSection({ product }: { product: JfProduct }) {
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
