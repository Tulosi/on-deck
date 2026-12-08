// Admin → Email (stage 5 of docs/ADMIN-BUILD-PLAN.md). This site doesn't send its own email yet: invites and resets
// are links to copy, and sign-in emails come from the hosting service. The SMTP settings come with the self-hosted
// version, where On Deck sends its own mail.
import { Link } from 'react-router-dom'

export function AdminEmail() {
  return (
    <div className="space-y-3">
      <div className="space-y-2 rounded-lg border border-line bg-surface px-4 py-3">
        <p className="text-sm font-medium text-fg">Using copy-a-link</p>
        <p className="text-sm text-muted">
          Invites and password resets give you a link to copy and pass on however you like: a text, a chat, in person. Make them in{' '}
          <Link to="/admin?tab=users" className="text-accent-ink hover:underline">
            Users
          </Link>
          . Nothing needs setting up for this.
        </p>
      </div>
      <div className="space-y-2 rounded-lg border border-line bg-surface px-4 py-3">
        <p className="text-sm font-medium text-fg">Sign-in emails</p>
        <p className="text-sm text-muted">
          When someone uses “Forgot password?” on the sign-in page, the email comes from this site’s hosting service (Supabase), which sends
          only a few an hour. Nothing to do here unless resets start going missing: then set up a mail service in Supabase (Project settings
          → Authentication → SMTP).{' '}
          <a
            href="https://supabase.com/docs/guides/auth/auth-smtp"
            target="_blank"
            rel="noreferrer"
            className="text-accent-ink hover:underline"
          >
            How to<span className="sr-only"> set up SMTP in Supabase (opens in a new tab)</span>
          </a>
        </p>
      </div>
      <p className="text-sm text-faint">
        Sending invites and resets by email from On Deck itself, through a Gmail or iCloud address or a mail service, comes with the
        self-hosted version.
      </p>
    </div>
  )
}
