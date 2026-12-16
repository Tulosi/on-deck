// Admin: running this On Deck, apart from your own Settings. Only for the roles that can use it; each tab shows only
// for the roles allowed it. Stage 1 of docs/ADMIN-BUILD-PLAN.md: the area and its tabs; their contents come next.
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import clsx from 'clsx'
import { Bone, Loading } from '../components/Skeleton'
import { usePageTitle } from '../lib/usePageTitle'
import { arrowKeys } from '../lib/arrowKeys'
import { adminTabsFor, ROLE_NAMES, useRole, type AdminTab } from '../lib/roles'
import { AdminServices } from '../components/AdminServices'
import { AdminPeople } from '../components/AdminPeople'
import { AdminEmail } from '../components/AdminEmail'
import { SetupBanner } from './AdminSetup'
import { AdminUpdates } from '../components/AdminUpdates'
import { isSelfHosted } from '../lib/supabase'

const LABEL: Record<AdminTab, string> = { services: 'Services', users: 'Users', email: 'Email' }

const ABOUT: Record<AdminTab, { lead: string; detail: string }> = {
  services: {
    lead: 'The outside services On Deck gets its titles, scores and prices from, and whether each one is working.',
    detail: 'Each key is tested before it’s saved, and only its last four characters are ever shown again.',
  },
  users: {
    lead: 'Who has an account, invites, password resets, and who can join.',
    detail: 'Nobody’s library, ratings or history shows here, only how many titles they have.',
  },
  email: {
    lead: 'How On Deck sends invites and password resets.',
    detail: 'Email is optional: everything works without it.',
  },
}

export function Admin() {
  usePageTitle('Admin')
  const { role, loading } = useRole()
  const [params, setParams] = useSearchParams()
  const tabs = adminTabsFor(role)
  if (loading)
    return (
      <Loading label="Loading Admin" className="max-w-2xl space-y-6">
        <Bone className="h-8 w-32 rounded-md" />
        <Bone className="h-9 w-64 rounded-lg" />
        <Bone className="h-40 rounded-lg" />
      </Loading>
    )
  if (!tabs.length) return <Navigate to="/" replace />
  const asked = params.get('tab') as AdminTab | null
  const tab = asked && tabs.includes(asked) ? asked : tabs[0]
  const setTab = (t: AdminTab) =>
    setParams(
      (p) => {
        if (t === tabs[0]) p.delete('tab')
        else p.set('tab', t)
        return p
      },
      { replace: true },
    )
  const about = ABOUT[tab]

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-fg">Admin</h1>
        <p className="mt-1 text-sm text-muted">Running this On Deck, as its {ROLE_NAMES[role]}. Your own account is in Settings.</p>
      </div>
      {tabs.includes('services') && <SetupBanner />}
      {tabs.includes('services') && isSelfHosted && <AdminUpdates />}
      {tabs.length > 1 && (
        <div
          role="tablist"
          aria-label="Admin"
          onKeyDown={(e) => arrowKeys(e, tabs, tab, setTab)}
          className="flex w-fit gap-1 rounded-lg border border-line bg-bg p-1 text-sm"
        >
          {tabs.map((t) => (
            <button
              key={t}
              id={`admin-tab-${t}`}
              type="button"
              role="tab"
              aria-selected={tab === t}
              aria-controls="admin-panel"
              tabIndex={tab === t ? 0 : -1}
              onClick={() => setTab(t)}
              className={clsx(
                'h-9 rounded-md px-4 sm:h-8',
                tab === t ? 'bg-raised text-fg shadow-[inset_0_0_0_1px_var(--color-line)]' : 'text-muted hover:text-fg',
              )}
            >
              {LABEL[t]}
            </button>
          ))}
        </div>
      )}
      <section
        id="admin-panel"
        role={tabs.length > 1 ? 'tabpanel' : undefined}
        aria-labelledby={tabs.length > 1 ? `admin-tab-${tab}` : undefined}
        aria-label={tabs.length > 1 ? undefined : LABEL[tab]}
        className="space-y-4"
      >
        <div className="space-y-1">
          <p className="text-sm text-muted">{about.lead}</p>
          <p className="text-sm text-faint">
            {about.detail}
            {tab === 'services' && (
              <>
                {' '}
                <Link to="/admin/setup" className="text-accent-ink hover:underline">
                  Open the setup guide
                </Link>
              </>
            )}
          </p>
        </div>
        {tab === 'services' && <AdminServices />}
        {tab === 'users' && <AdminPeople />}
        {tab === 'email' && <AdminEmail />}
      </section>
    </div>
  )
}
