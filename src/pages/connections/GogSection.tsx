// Settings → Connections → GOG.
import { RowActions, RowMessage, inputClass, primaryButtonClass, type Note } from '../settingsParts'
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useAuth } from '../../lib/auth'
import { friendlyError, useProfile, useUpdateProfile } from '../../lib/integrations'
import { undoable } from '../../lib/toast'
import { checkGogOwned, linkGog, unlinkGog } from '../../lib/gog'
import clsx from 'clsx'
import { ConnectionItem, Connected, Part, useFold, type ItemState } from '../connectionShell'
import { useFieldError, loneQuiet, libraryResult, GameParts } from './shared'

/**
 * GOG has no sign-in for other apps, so this links a public GOG profile by username: its game list gives ownership,
 * play time (time played through GOG Galaxy) and last played.
 */
export function GogSection() {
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
