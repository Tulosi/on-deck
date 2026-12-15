// Settings → Connections → Plex, with its optional Seerr.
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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, X } from 'lucide-react'
import { useAuth } from '../../lib/auth'
import {
  friendlyError,
  linkPlex,
  testSeerr,
  unlinkPlex,
  usePlexServers,
  usePlexStatus,
  useProfile,
  useUpdateProfile,
} from '../../lib/integrations'
import { undoable } from '../../lib/toast'
import { Breakable, ConnectionItem, Connected, ConnectedSkeleton, Part, useFold, type ItemState } from '../connectionShell'
import { cleanUrl, hostOf, isCancel, recheckLibrary, useFieldError, loneQuiet, useChangeAddress } from './shared'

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

export function PlexSection() {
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
