// "On your server": Plex (via Seerr) and / or Jellyfin, from the stored availability on each library item.
import type { UserItem } from '../types'
import { jfName } from './jfName'

/** The user's media servers that have this movie / show, e.g. ["Plex", "Jellyfin"]. */
export function serversWith(item: UserItem): string[] {
  return [item.plex === 'available' && 'Plex', item.jellyfin === 'available' && jfName()].filter(Boolean) as string[]
}

/** On Plex or Jellyfin. */
export const onServer = (item: UserItem) => serversWith(item).length > 0

/** "Plex", "Jellyfin" or "Plex and Jellyfin"; null when on neither. */
export function serverLabel(item: UserItem): string | null {
  const s = serversWith(item)
  return s.length ? s.join(' and ') : null
}

/** "Requested on Plex", "Requested on Jellyfin" …; null when there's no open request. */
export function requestedLabel(item: UserItem): string | null {
  const s = [item.plex === 'requested' && 'Plex', item.jellyfin === 'requested' && jfName()].filter(Boolean)
  return s.length ? `Requested on ${s.join(' and ')}` : null
}

/** The servers that were checked for this title (linked ones), for "Not on Plex" / "Not on Jellyfin". */
export function serversChecked(item: UserItem): string[] {
  return [item.plex != null && 'Plex', item.jellyfin != null && jfName()].filter(Boolean) as string[]
}
