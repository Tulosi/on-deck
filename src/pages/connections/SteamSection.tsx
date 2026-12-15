// Settings → Connections → Steam.
import { RowActions, RowMessage, primaryButtonClass, type Note } from '../settingsParts'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useAuth } from '../../lib/auth'
import { friendlyError, useProfile, useUpdateProfile } from '../../lib/integrations'
import { checkSteamOwned, startSteamLogin, steamReplyParams, unlinkSteam, verifySteam } from '../../lib/steam'
import { undoable } from '../../lib/toast'
import { ConnectionItem, Connected, Part, useFold, type ItemState } from '../connectionShell'
import { loneQuiet, libraryResult, GameParts } from './shared'

export function SteamSection() {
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
