// Settings → Connections: Plex, Jellyfin or Emby (each with its own optional Seerr), Steam and GOG.
import { buttonClass } from './settingsParts'
import { Link } from 'react-router-dom'
import { FileUp } from 'lucide-react'
import { SERVICES, type FileService } from '../lib/fileImport'
import { type MediaType } from '../types'
import { guideLink } from '../components/GuideReturn'
import { ConnectionGroup, ConnectionsFold } from './connectionShell'
import { SteamSection } from './connections/SteamSection'
import { GogSection } from './connections/GogSection'
import { PlexSection } from './connections/PlexSection'
import { MediaServerSection } from './connections/MediaServerSection'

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
