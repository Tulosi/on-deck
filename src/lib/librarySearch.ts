// What's typed in the top bar's search box while you're on the Library, shared with the Library page so the posters
// narrow on every key. The address (?q=) follows once you pause (SearchBox), for reloads, links and Back; writing it
// on every key raced the router, which could drop a write and put older words back in the box mid-typing.
import { useSyncExternalStore } from 'react'

let value = ''
const listeners = new Set<() => void>()

export function setLibrarySearch(next: string) {
  if (next === value) return
  value = next
  for (const l of listeners) l()
}

export const getLibrarySearch = () => value

export function useLibrarySearch(): string {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange)
      return () => listeners.delete(onChange)
    },
    () => value,
  )
}
