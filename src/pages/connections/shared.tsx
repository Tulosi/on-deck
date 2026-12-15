// Pieces shared by the Connections sections: address cleanup, field errors, the library re-check after a link.
import { RowActions, RowMessage, Toggle, buttonClass, quietButtonClass, type Note } from '../settingsParts'
import { useEffect, useId, useRef, useState } from 'react'
import { type QueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { refreshAvailability } from '../../lib/titleSources'
import clsx from 'clsx'
import { Part } from '../connectionShell'

/** A typed server address: trims it, drops trailing slashes, and adds https:// when no scheme was typed (blank stays blank). */
export function cleanUrl(raw: string): string {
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

export const isCancel = (err: unknown) => err instanceof Error && err.message === 'cancelled'

/** After linking a media server: re-check where everything is, then refresh the library. */
export function recheckLibrary(queryClient: QueryClient, userId: string | undefined) {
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
export function useFieldError(note: Note) {
  const ref = useRef<HTMLInputElement>(null)
  const id = useId()
  const failed = !!note && !note.ok
  useEffect(() => {
    if (failed) ref.current?.focus()
  }, [failed, note])
  return { ref, msgId: id, fieldProps: { 'aria-invalid': failed || undefined, 'aria-describedby': failed ? id : undefined } }
}

/** Disconnect on its own (no Change beside it): lined up with the panel's edge. */
export const loneQuiet = clsx(quietButtonClass, '-ml-2')

/** Library check result: "2 newly owned. 1 moved to In progress." */
export function libraryResult(r: { private?: boolean; newlyOwned?: number; newlyStarted?: number }, privateText: string): Note {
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
export function GameParts({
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

/** Change opens the address in place; Cancel or Escape puts focus back on Change. */
export function useChangeAddress() {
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
