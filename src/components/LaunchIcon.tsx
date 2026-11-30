import { Gamepad2 } from 'lucide-react'
import { SteamIcon } from './SteamIcon'

/** The icon for a game's launch link: Steam's logo for the Steam app, a controller for GOG Galaxy. */
export function LaunchIcon({ href, className }: { href: string; className?: string }) {
  return href.startsWith('steam:') ? <SteamIcon className={className} /> : <Gamepad2 className={className} aria-hidden="true" />
}

/** Tooltip for a launch link. */
export const launchHint = (href: string) => (href.startsWith('steam:') ? 'Start the game in the Steam app' : 'Open the game in GOG Galaxy, where Play is')
