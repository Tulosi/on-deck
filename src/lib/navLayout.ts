// Sidebar order, rearranged by drag and drop (or Alt + ↑/↓). Saved to profiles.nav_layout when signed in,
// kept in this browser otherwise. Three independent sections, so nothing crosses the divider:
//   main: Home · Library (with its types) · Calendar (key 'waitlist')      types: order of Movies / TV / Games / Books
//   collections: your collections, below the divider
//   tabs: the phone tab bar's chosen tabs, in order (the rest go under More)
//   more: the order of the pages under More (those not in the tab bar)
//   hidden: default collections the user has hidden (Waitlist, Early Access, Deals)
//   collapsed: nav groups folded shut (any line with links under it: 'library', 'collections')
//   pinned: collections shown on Home as rows, in the order they were pinned
import { useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { tabsFrom } from '../components/nav'
import type { MediaType } from '../types'
import { useAuth } from './auth'
import { useProfile, useUpdateProfile } from './integrations'

export type Section = 'main' | 'types' | 'collections' | 'tabs' | 'more' | 'hidden' | 'collapsed' | 'pinned'
export type NavLayout = Partial<Record<Section, string[]>>

export const DEFAULT_MAIN = ['home', 'library', 'waitlist']
export const DEFAULT_TYPES = ['tv', 'movie', 'game', 'book']
const LOCAL_KEY = 'ondeck.navLayout'

/** Saved order first (known keys only), then anything new in its default position. */
export function ordered(keys: string[], saved: string[] | undefined): string[] {
  const known = (saved ?? []).filter((k) => keys.includes(k))
  return [...known, ...keys.filter((k) => !known.includes(k))]
}

/** Moves `key` to sit before `beforeKey` (null = to the end). */
export function moveTo(list: string[], key: string, beforeKey: string | null): string[] {
  const rest = list.filter((k) => k !== key)
  const at = beforeKey == null ? rest.length : rest.indexOf(beforeKey)
  rest.splice(at < 0 ? rest.length : at, 0, key)
  return rest
}

/** Moves `key` one place up (-1) or down (+1). */
export function nudge(list: string[], key: string, by: -1 | 1): string[] {
  const i = list.indexOf(key)
  const j = i + by
  if (i < 0 || j < 0 || j >= list.length) return list
  const next = [...list]
  ;[next[i], next[j]] = [next[j], next[i]]
  return next
}

function readLocal(): NavLayout {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_KEY) ?? '{}') as NavLayout
  } catch {
    return {}
  }
}

const LOCAL_QUERY = ['nav-layout-local']

/**
 * Current layout + a saver for one section's new order. The layout lives in the React Query cache (the
 * profile when signed in, a local entry when signed out), so the sidebar, tab bar and Settings all update
 * together the moment anything moves.
 */
export function useNavLayout(): [NavLayout, (section: Section, order: string[]) => void, (patch: NavLayout) => void] {
  const { user } = useAuth()
  const profile = useProfile()
  const update = useUpdateProfile()
  const queryClient = useQueryClient()
  const local = useQuery({ queryKey: LOCAL_QUERY, queryFn: readLocal, staleTime: Infinity, enabled: !user })

  const layout: NavLayout = user ? ((profile.data?.nav_layout as NavLayout | undefined) ?? {}) : (local.data ?? {})

  // Several sections at once (Reset): one write, so the second doesn't undo the first.
  const saveMany = (patch: NavLayout) => {
    const next = { ...layout, ...patch }
    if (!user) {
      queryClient.setQueryData(LOCAL_QUERY, next)
      try {
        localStorage.setItem(LOCAL_KEY, JSON.stringify(next))
      } catch {
        // remembering is optional
      }
      return
    }
    // Show it everywhere straight away, then save.
    queryClient.setQueryData(['profile', user.id], (p: Record<string, unknown> | undefined) => (p ? { ...p, nav_layout: next } : p))
    void update({ nav_layout: next })
  }
  const save = (section: Section, order: string[]) => saveMany({ [section]: order })
  return [layout, save, saveMany]
}

/**
 * Nav groups that fold: every nav line with links under it gets a chevron (sidebar and the phone's More sheet
 * share the state). Saved with the rest of the layout, so it follows you between devices.
 */
export function useNavFolds(): [(key: string) => boolean, (key: string) => void] {
  const [layout, save] = useNavLayout()
  const shut = layout.collapsed ?? []
  return [(key) => shut.includes(key), (key) => save('collapsed', shut.includes(key) ? shut.filter((k) => k !== key) : [...shut, key])]
}

/** Collections pinned to Home: whether one is pinned, and a toggle (a new pin goes last). */
export function useHomePins(): [string[], (id: string) => void] {
  const [layout, save] = useNavLayout()
  const pinned = layout.pinned ?? []
  return [pinned, (id) => save('pinned', pinned.includes(id) ? pinned.filter((k) => k !== id) : [...pinned, id])]
}

const PHONE = '(max-width: 767.98px)'
const subscribePhone = (cb: () => void) => {
  const m = matchMedia(PHONE)
  m.addEventListener('change', cb)
  return () => m.removeEventListener('change', cb)
}

/**
 * The four media types in your own nav order, for type chips and tabs everywhere: the sidebar's Library order
 * (TV shows, Movies, Games, Books unless rearranged). On phones, a customised tab bar's order wins, with any types
 * not in the bar following in sidebar order.
 */
export function useTypeOrder(): MediaType[] {
  const [layout] = useNavLayout()
  const phone = useSyncExternalStore(
    subscribePhone,
    () => matchMedia(PHONE).matches,
    () => false,
  )
  const sidebar = ordered(DEFAULT_TYPES, layout.types) as MediaType[]
  if (!phone || !layout.tabs?.length) return sidebar
  const inBar = tabsFrom(layout.tabs).filter((k): k is MediaType => (sidebar as string[]).includes(k))
  return [...inBar, ...sidebar.filter((t) => !inBar.includes(t))]
}
