import { useEffect, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { BookOpen, Film, Gamepad2, Tv, type LucideIcon } from 'lucide-react'
import clsx from 'clsx'
import { useAuth } from '../lib/auth'
import { coverProps, coverThumb } from '../lib/images'
import { libraryKey } from '../lib/library'
import { refreshTitle } from '../lib/titleSources'
import type { MediaType, Title } from '../types'

const typeIcon: Record<MediaType, LucideIcon> = { movie: Film, tv: Tv, game: Gamepad2, book: BookOpen }

/** Covers already sent for a refresh this session (so a cover that keeps failing isn't asked about in a loop). */
const refreshed = new Set<string>()

/**
 * Poster/cover art that copes with a failed load. A dropped connection gets one retry; if it fails again, the
 * stored link is probably out of date (TMDB and others replace poster files), so the type icon shows and the title
 * is re-fetched from its source in the background, which brings the current cover.
 */
export function Cover({
  title,
  sizes,
  className = 'size-full object-cover',
  fallback,
  thumb,
  ...img
}: {
  title: Pick<Title, 'id' | 'mediaType' | 'coverUrl' | 'sourceKey'>
  sizes: string
  className?: string
  /** Shown with no cover, or once it has failed twice. Default: the type icon. */
  fallback?: ReactNode
  /** Big covers: draw the small copy behind it until the sharp one has loaded. */
  thumb?: boolean
  loading?: 'lazy' | 'eager'
  decoding?: 'async' | 'auto' | 'sync'
  fetchPriority?: 'high' | 'low' | 'auto'
  draggable?: boolean
}) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  // Failures for the URL currently shown; a new cover URL (after the refresh) starts again from 0.
  const [failed, setFailed] = useState<{ url?: string; n: number }>({ n: 0 })
  const url = title.coverUrl
  const tries = failed.url === url ? failed.n : 0

  const refresh = () => {
    if (!user || !title.sourceKey || refreshed.has(title.id)) return
    refreshed.add(title.id)
    void refreshTitle(title.sourceKey).then(() => queryClient.invalidateQueries({ queryKey: libraryKey(user.id) }))
  }

  // A movie or show stored with no poster (TMDB nearly always has one, so it was probably missing when it was
  // added): fetch it again once to pick it up.
  const missingTmdb = !url && /^(movie|tv):tmdb:/.test(title.sourceKey ?? '')
  useEffect(() => {
    if (missingTmdb) refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missingTmdb, title.id])

  if (!url || tries >= 2) {
    if (fallback) return <>{fallback}</>
    const Icon = typeIcon[title.mediaType]
    return (
      <div className="grid size-full place-items-center bg-gradient-to-br from-raised to-surface">
        <Icon className="size-1/3 max-h-8 max-w-8 text-faint" strokeWidth={1.25} aria-hidden="true" />
      </div>
    )
  }

  const props = coverProps(url, sizes)
  const onError = () => {
    const n = tries + 1
    setFailed({ url, n })
    if (n >= 2) refresh()
  }

  const small = thumb && tries === 0 ? coverThumb(url) : null
  return (
    <img
      // The retry asks for the plain size (no srcset), with a marker so the browser doesn't reuse the failed answer,
      // and without crossOrigin in case the host stopped allowing it.
      key={tries}
      {...(tries === 0 ? props : { src: `${props.src}${props.src.includes('?') ? '&' : '?'}retry=1` })}
      {...img}
      // TMDB and IGDB allow it; it lets the service worker keep a copy, so a cover seen once shows at once after.
      crossOrigin={tries === 0 && /^https:\/\/(image\.tmdb\.org|images\.igdb\.com)\//.test(url) ? 'anonymous' : undefined}
      alt=""
      onError={onError}
      className={clsx(className)}
      style={small ? { backgroundImage: `url("${small}")`, backgroundSize: 'cover' } : undefined}
    />
  )
}
