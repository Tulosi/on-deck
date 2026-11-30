import { ExternalLink } from 'lucide-react'
import { steamStore } from '../lib/steam'
import { gameLaunch } from '../lib/gameLinks'
import type { UserItem } from '../types'
import { LaunchIcon, launchHint } from './LaunchIcon'

/**
 * Title page, games: the Steam store listing (in the browser) and, on a computer, Launch in the Steam app or Open in
 * GOG Galaxy (whichever tracks the game: the "Track from" choice, else Steam, else GOG).
 * `launch: false` leaves out the launch button (a game you haven't added, so likely don't own).
 */
export function SteamButtons({ item, launch: canLaunch = true }: { item: UserItem; launch?: boolean }) {
  const appId = item.title.steamAppId
  const store = appId ? steamStore(appId) : null
  const launch = canLaunch ? gameLaunch(item) : undefined
  if (!store && !launch) return null
  return (
    <div className="flex flex-wrap gap-2">
      {store && (
        <a
          href={store.href}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-10 items-center gap-2 rounded-md bg-accent px-4 text-sm font-semibold text-accent-fg hover:brightness-105 active:scale-[0.98]"
        >
          {store.label}
          <ExternalLink className="size-3.5" aria-hidden="true" />
        </a>
      )}
      {launch && (
        <a
          href={launch.href}
          title={launchHint(launch.href)}
          className="inline-flex h-10 items-center gap-2 rounded-md border border-line px-4 text-sm text-fg hover:bg-raised"
        >
          <LaunchIcon href={launch.href} className="size-3.5" />
          {launch.label}
        </a>
      )}
    </div>
  )
}
