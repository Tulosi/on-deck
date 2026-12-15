import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { QueryClient } from '@tanstack/react-query'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { CACHE_BUSTER, persister, shouldKeep } from './lib/offlineCache'
import '@fontsource-variable/chivo'
import '@fontsource-variable/chivo-mono'
import './index.css'
import { AppShell } from './components/AppShell'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Home } from './pages/Home'
import { NotFound } from './pages/Placeholders'
import { lazyPage } from './components/LazyPage'
import { watchForUpdates } from './lib/pwaUpdate'
import { answerWindowKind } from './lib/push'

// Home and Library are where most visits land, so they ship in the main bundle.
// Everything else loads when first opened.
const Library = lazyPage(() => import('./pages/Library'), 'Library')
const TitleDetail = lazyPage(() => import('./pages/TitleDetail'), 'TitleDetail')
const TitlePreview = lazyPage(() => import('./pages/TitlePreview'), 'TitlePreview')
const Login = lazyPage(() => import('./pages/Login'), 'Login')
const ResetPassword = lazyPage(() => import('./pages/ResetPassword'), 'ResetPassword')
const SharedList = lazyPage(() => import('./pages/SharedList'), 'SharedList')
const Settings = lazyPage(() => import('./pages/Settings'), 'Settings')
const Admin = lazyPage(() => import('./pages/Admin'), 'Admin')
const AdminSetup = lazyPage(() => import('./pages/AdminSetup'), 'AdminSetup')
const Join = lazyPage(() => import('./pages/Join'), 'Join')
const Welcome = lazyPage(() => import('./pages/Welcome'), 'Welcome')
const Waitlist = lazyPage(() => import('./pages/Waitlist'), 'Waitlist')
const SearchPage = lazyPage(() => import('./pages/Search'), 'SearchPage')
const ImportPage = lazyPage(() => import('./pages/Import'), 'ImportPage')
const ImportFile = lazyPage(() => import('./pages/ImportFile'), 'ImportFile')
const Logbook = lazyPage(() => import('./pages/Logbook'), 'Logbook')
const Collections = lazyPage(() => import('./pages/Collections'), 'Collections')
const CollectionDetail = lazyPage(() => import('./pages/Collections'), 'CollectionDetail')

/** The Waitlist page was renamed Calendar; old links keep working. */
function RedirectWaitlist() {
  const { search } = useLocation()
  return <Navigate to={`/calendar${search.replace('view=calendar', 'view=month')}`} replace />
}
import { AuthProvider } from './lib/auth'

// gcTime: kept a day, so the copy saved on this device (offlineCache) can be restored on the next visit.
const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 5 * 60_000, gcTime: 24 * 60 * 60_000, refetchOnWindowFocus: false } },
})

// The title page is opened from almost everywhere, and Library is one tap away: load their code once the app is idle, so the first poster tap
// can morph straight into it instead of waiting on a loading placeholder.
const idle = window.requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 1500))
idle(() => {
  TitleDetail.preload()
  Library.preload()
})

watchForUpdates()
answerWindowKind()

// BASE_URL is "/" in dev and "/on-deck/" on GitHub Pages. Kept with its trailing slash, so Home's address is
// "/on-deck/", not "/on-deck": the installed app's scope is "/on-deck/", and anything outside it (even the address
// without the slash) makes the browser show its own bar over the app.
const basename = import.meta.env.BASE_URL
// Firefox for Android loses the phone tab bar while a view transition runs (switching Library types, re-sorting,
// opening a title): it vanishes for a moment. Without view transitions there, React just applies the change at
// once (it falls back when the browser can't start one), and the bar stays put.
if (/Android/.test(navigator.userAgent) && /Firefox\//.test(navigator.userAgent)) {
  Object.defineProperty(document, 'startViewTransition', { value: undefined, configurable: true })
}
// The router can't read the address without the slash (an old link or bookmark), so add it before it starts.
if (basename !== '/' && window.location.pathname === basename.slice(0, -1)) {
  history.replaceState(history.state, '', basename + window.location.search + window.location.hash)
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary scope="app">
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{
          persister,
          buster: CACHE_BUSTER,
          maxAge: 7 * 24 * 60 * 60_000,
          dehydrateOptions: { shouldDehydrateQuery: shouldKeep },
        }}
      >
        <AuthProvider>
          <BrowserRouter basename={basename}>
            <Routes>
              <Route path="/s/:token" element={<SharedList />} />
              <Route element={<AppShell />}>
                <Route index element={<Home />} />
                <Route path="library" element={<Library />} />
                {/* Old category pages → Library shortcuts. */}
                <Route path="movies" element={<Navigate to="/library?type=movie" replace />} />
                <Route path="tv" element={<Navigate to="/library?type=tv" replace />} />
                <Route path="games" element={<Navigate to="/library?type=game" replace />} />
                <Route path="books" element={<Navigate to="/library?type=book" replace />} />
                <Route path="title/:id" element={<TitleDetail />} />
                <Route path="preview/:type/:source/:id" element={<TitlePreview />} />
                <Route path="calendar" element={<Waitlist />} />
                <Route path="search" element={<SearchPage />} />
                <Route path="import/:source" element={<ImportPage />} />
                <Route path="import-file/:service" element={<ImportFile />} />
                <Route path="waitlist" element={<RedirectWaitlist />} />
                <Route path="collections" element={<Collections />} />
                <Route path="collections/:id" element={<CollectionDetail />} />
                <Route path="logbook" element={<Logbook />} />
                <Route path="stats" element={<Navigate to="/logbook?tab=stats" replace />} />
                <Route path="settings" element={<Settings />} />
                <Route path="admin" element={<Admin />} />
                <Route path="admin/setup" element={<AdminSetup />} />
                <Route path="login" element={<Login />} />
                <Route path="join/:token" element={<Join />} />
                <Route path="welcome" element={<Welcome />} />
                <Route path="reset-password" element={<ResetPassword />} />
                <Route path="*" element={<NotFound />} />
              </Route>
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </PersistQueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
)
