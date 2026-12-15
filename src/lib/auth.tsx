import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { data as backend } from './data'
import type { AuthSession as Session, AuthUser as User } from './data/types'
import { clearOfflineCache } from './offlineCache'

interface AuthState {
  session: Session | null
  user: User | null
  /** True until the stored session (if any) has been read on startup. */
  loading: boolean
}

const AuthContext = createContext<AuthState>({ session: null, user: null, loading: false })

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(backend !== null)

  useEffect(() => {
    if (!backend) return
    // Also completes email-confirmation links (?code=…) thanks to the PKCE flow.
    void backend.auth.getSession().then((current) => {
      setSession(current)
      setLoading(false)
    })
    return backend.auth.onChange((event, next) => {
      // However the session ends (sign-out here, on another tab, or expired), don't keep the library on the device.
      if (event === 'SIGNED_OUT') void clearOfflineCache()
      setSession(next)
    })
  }, [])

  return <AuthContext.Provider value={{ session, user: session?.user ?? null, loading }}>{children}</AuthContext.Provider>
}

export const useAuth = () => useContext(AuthContext)

/** Where Supabase should send people back to after confirming their email. */
export const authRedirectUrl = () => window.location.origin + import.meta.env.BASE_URL

/** Where the password-reset email link lands. */
export const resetRedirectUrl = () => authRedirectUrl() + 'reset-password'
