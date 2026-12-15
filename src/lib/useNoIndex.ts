import { useEffect } from 'react'

/** For pages whose address holds a secret (a share or invite link): ask search engines to skip them and browsers to keep the address to themselves. */
export function useNoIndex() {
  useEffect(() => {
    const add = (name: string, content: string) => {
      const m = document.createElement('meta')
      m.name = name
      m.content = content
      document.head.appendChild(m)
      return m
    }
    const tags = [add('robots', 'noindex, nofollow'), add('referrer', 'same-origin')]
    return () => tags.forEach((t) => t.remove())
  }, [])
}
