// One-tap Add for a title that isn't in the library yet (More like this, and the popular picks in the setup guide and
// on the empty Home): fetches it from its source, adds it as Want to …, and offers Undo.
import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { similarKey, type Similar } from './extras'
import { libraryKey, useAddTitle, useItems } from './library'
import { fetchTitle } from './titleSources'
import { useAuth } from './auth'
import { supabase } from './supabase'
import { plainError } from './errors'
import { toast } from './toast'

export type AddState = 'adding' | 'added'

export function useAddSimilar() {
  const { allItems } = useItems()
  const addTitle = useAddTitle()
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const [adding, setAdding] = useState<Record<string, AddState>>({})
  /** Library items by source key (and the sample library's own keys). */
  const mine = useMemo(
    () => new Map(allItems.flatMap((i) => [[i.title.sourceKey, i] as const, [`${i.title.mediaType}:sample:${i.title.id}`, i] as const])),
    [allItems],
  )
  const forget = (k: string) =>
    setAdding((a) => {
      const rest = { ...a }
      delete rest[k]
      return rest
    })

  const add = async (s: Similar) => {
    const k = similarKey(s)
    setAdding((a) => ({ ...a, [k]: 'adding' }))
    try {
      const n = Number(s.sourceId)
      const row = await fetchTitle(
        s.source === 'tmdb'
          ? { mediaType: s.mediaType, tmdbId: n }
          : s.source === 'igdb'
            ? { mediaType: 'game', igdbId: n }
            : { mediaType: 'book', hardcoverId: n },
      )
      await addTitle(row.id, s.mediaType)
      setAdding((a) => ({ ...a, [k]: 'added' }))
      toast({
        message: `Added “${s.title}” to your library.`,
        key: `similar-${k}`,
        action: {
          label: 'Undo',
          onClick: async () => {
            const { error } = await supabase!
              .from('user_items')
              .delete()
              .eq('title_id', row.id)
              .eq('user_id', user?.id ?? '')
            if (error) return toast({ message: `Couldn’t take “${s.title}” back off. Remove it from its page.` })
            forget(k)
            await queryClient.invalidateQueries({ queryKey: libraryKey(user?.id) })
          },
        },
      })
    } catch (err) {
      forget(k)
      toast({ message: plainError(err, 'Couldn’t add that. Try again.') })
    }
  }

  return { add, adding, mine }
}
