import { Link, useLocation } from 'react-router-dom'
import { LogIn } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../lib/auth'
import { useSampleCardOpen } from '../lib/sampleCard'
import { supabase } from '../lib/supabase'
import { clearOfflineCache } from '../lib/offlineCache'
import { Logo } from './Logo'
import { NotificationBell } from './NotificationBell'
import { AccountMenu } from './AccountMenu'
import { SearchBox } from './SearchBox'

export function TopBar() {
  const { user, loading } = useAuth()
  const { pathname } = useLocation()
  const queryClient = useQueryClient()
  // Home's sample card has its own Sign in; one lemon one is enough.
  const cardOpen = useSampleCardOpen()
  const quiet = pathname === '/' && cardOpen
  // Sign-in and joining keep only the logo: no search or Settings to pull you away midway.
  const bare = pathname === '/login' || pathname.startsWith('/join/')

  async function signOut() {
    await supabase?.auth.signOut()
    queryClient.clear()
    void clearOfflineCache()
  }

  return (
    <header className="vt-chrome-top sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-bg/85 px-4 backdrop-blur md:px-6">
      <Link to="/" className={bare ? 'hit' : 'hit md:hidden'} aria-label="On Deck home">
        <Logo />
      </Link>

      {/* The Search page has its own box, so the bar doesn't show a second one there. */}
      {!bare && pathname !== '/search' && <SearchBox />}

      <div className="ml-auto flex items-center gap-1">
        {user ? (
          <>
            <NotificationBell />
            <AccountMenu email={user.email ?? ''} onSignOut={() => void signOut()} />
          </>
        ) : (
          // Signed out: the sample-data note lives here instead of in a banner under the bar (it took a row of
          // its own on every page). Not on the Sign in page itself.
          !loading &&
          !bare && (
            <>
              <span className="mr-1 hidden text-xs text-muted sm:inline">Trying the sample library</span>
              <Link
                to="/login"
                className={
                  quiet
                    ? 'hit flex h-8 items-center gap-1.5 rounded-full border border-line px-3 text-sm font-medium text-fg hover:border-faint'
                    : 'hit flex h-8 items-center gap-1.5 rounded-full bg-accent px-3 text-sm font-medium text-accent-fg hover:brightness-95'
                }
              >
                <LogIn className="size-4" />
                Sign in
              </Link>
            </>
          )
        )}
      </div>
    </header>
  )
}
