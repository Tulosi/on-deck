// The setup guide (stage 3 of docs/ADMIN-BUILD-PLAN.md): the outside services one at a time, each with why it's
// needed, numbered steps with direct links, and its key fields with Test and save. Full page, outside the normal
// layout. The step is in the address (?step=), so Back works; Admin → Services opens a single step on its own
// (&from=services) and comes back afterwards.
import { useEffect, useRef, useState, type RefObject } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import clsx from 'clsx'
import { Check, ExternalLink } from 'lucide-react'
import { usePageTitle } from '../lib/usePageTitle'
import { adminTabsFor, useRole } from '../lib/roles'
import { usePeople, useRefreshServices, useServices, type AdminService, type CheckReply } from '../lib/adminApi'
import { plainError } from '../lib/errors'
import {
  readSetupProgress,
  SETUP_STEPS,
  setupStepById,
  writeSetupProgress,
  type SetupProgress,
  type SetupServiceId,
  type SetupStep,
} from '../lib/setupSteps'
import { KeyForm, STATE } from '../components/AdminServices'
import { WhoCanJoin } from '../components/AdminPeople'
import { buttonClass, primaryButtonClass } from './settingsParts'
import { Bone, Loading } from '../components/Skeleton'

const isSetUp = (s: AdminService | undefined) => !!s && s.source !== 'none'

/** Where the guide is: Welcome, a service, Who can join, or Done. */
/** A stable ref callback (so it runs once, when the element appears): focus it. */
const focusSelf = (el: HTMLElement | null) => el?.focus({ preventScroll: true })

type Place = 'welcome' | 'join' | 'done' | SetupServiceId

export function AdminSetup() {
  usePageTitle('Set up On Deck')
  const { role, loading } = useRole()
  const { data, isPending, error } = useServices()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const [progress, setProgress] = useState<SetupProgress>(readSetupProgress)
  const heading = useRef<HTMLHeadingElement>(null)

  const asked = params.get('step')
  const fromServices = params.get('from') === 'services'
  // A new self-hosted install: this guide comes first, then the owner's own library guide.
  const firstRun = params.get('first') === '1'
  const step = setupStepById(asked)
  const at: Place = step ? step.id : asked === 'done' || asked === 'join' ? asked : 'welcome'

  // A new step: back to the top, and focus on its heading so it's read out and Tab starts there.
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    window.scrollTo({ top: 0 })
    heading.current?.focus({ preventScroll: true })
  }, [at])

  if (loading) return null
  if (!adminTabsFor(role).includes('services')) return <Navigate to="/" replace />

  const byId = new Map(data?.services.map((s) => [s.id, s]))
  const save = (p: SetupProgress) => {
    setProgress(p)
    writeSetupProgress(p)
  }
  const go = (to: Place) => setParams({ ...(to === 'welcome' ? {} : { step: to }), ...(firstRun ? { first: '1' } : {}) })
  const backToServices = () => navigate('/admin?tab=services')
  const index = step ? SETUP_STEPS.indexOf(step) : -1
  const next = () => {
    if (fromServices) return backToServices()
    go(index + 1 < SETUP_STEPS.length ? SETUP_STEPS[index + 1].id : 'join')
  }
  const back = () => go(index > 0 ? SETUP_STEPS[index - 1].id : 'welcome')
  const skip = (id: SetupServiceId) => {
    if (!progress.skipped.includes(id)) save({ ...progress, skipped: [...progress.skipped, id] })
    next()
  }
  // Where leaving the guide goes: the personal guide on a first run, else Admin.
  const leaveTo = firstRun ? '/welcome' : '/admin'
  const finish = (to: string) => {
    save({ ...progress, finishedAt: new Date().toISOString() })
    navigate(to)
  }

  return (
    <div className="mx-auto w-full max-w-4xl md:mt-6">
      <div className="mb-6 flex items-center justify-between gap-4">
        <p className="text-sm text-muted">{fromServices ? 'Admin → Services' : 'Setting up On Deck'}</p>
        <Link
          to={fromServices ? '/admin?tab=services' : leaveTo}
          onClick={firstRun ? () => save({ ...progress, finishedAt: new Date().toISOString() }) : undefined}
          className="hit text-sm text-muted hover:text-fg"
        >
          {fromServices ? 'Back to Services' : firstRun ? 'Skip to your library setup' : 'Leave setup'}
        </Link>
      </div>

      <div className={clsx('grid gap-8', !fromServices && 'md:grid-cols-[13rem_minmax(0,1fr)]')}>
        {!fromServices && <Rail at={at} byId={byId} progress={progress} onPick={go} />}

        <div className="max-w-xl min-w-0">
          {/* Phones have no rail: where you are, on every step after the welcome. */}
          {!fromServices && at !== 'welcome' && (
            <p className="mb-2 text-xs text-faint md:hidden">
              Step {at === 'join' ? SETUP_STEPS.length + 1 : at === 'done' ? SETUP_STEPS.length + 2 : index + 1} of {SETUP_STEPS.length + 2}
            </p>
          )}
          {isPending ? (
            <Loading label="Loading services" className="space-y-3">
              <Bone className="h-8 w-48 rounded-md" />
              <Bone className="h-40 rounded-lg" />
            </Loading>
          ) : error ? (
            <p role="alert" className="text-sm text-bad">
              {plainError(error, 'Couldn’t load the services. Try again.')}
            </p>
          ) : at === 'welcome' ? (
            <Welcome
              heading={heading}
              done={SETUP_STEPS.filter((s) => isSetUp(byId.get(s.id))).length}
              moviesReady={isSetUp(byId.get('tmdb'))}
              onStart={() => go(SETUP_STEPS[0].id)}
              onLater={() => finish(leaveTo)}
            />
          ) : at === 'join' ? (
            <JoinStep heading={heading} onBack={() => go(SETUP_STEPS[SETUP_STEPS.length - 1].id)} onNext={() => go('done')} />
          ) : at === 'done' ? (
            <Done heading={heading} byId={byId} onFinish={finish} firstRun={firstRun} />
          ) : (
            step && (
              <ServiceStep
                key={step.id}
                heading={heading}
                step={step}
                service={byId.get(step.id)}
                canSave={!!data?.canSave}
                fromServices={fromServices}
                onBack={index > 0 || !fromServices ? back : undefined}
                onNext={next}
                onSkip={() => skip(step.id)}
              />
            )
          )}
        </div>
      </div>
    </div>
  )
}

function Rail({
  at,
  byId,
  progress,
  onPick,
}: {
  at: string
  byId: Map<string, AdminService>
  progress: SetupProgress
  onPick: (to: Place) => void
}) {
  const item = (id: Place, label: string, mark?: 'done' | 'skipped') => (
    <li key={id}>
      <button
        type="button"
        onClick={() => onPick(id)}
        aria-current={at === id ? 'step' : undefined}
        className={clsx(
          'flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm',
          at === id ? 'bg-raised text-fg' : 'text-muted hover:text-fg',
        )}
      >
        <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
          {mark === 'done' && <Check className="size-4 text-good" aria-label="Set up" />}
        </span>
        <span className="min-w-0 flex-1 text-pretty">{label}</span>
        {mark === 'skipped' && <span className="text-xs text-faint">Skipped</span>}
      </button>
    </li>
  )
  return (
    <nav aria-label="Setup steps" className="hidden md:block">
      <ol className="space-y-0.5">
        {item('welcome', 'Welcome')}
        {SETUP_STEPS.map((s) =>
          item(s.id, s.title, isSetUp(byId.get(s.id)) ? 'done' : progress.skipped.includes(s.id) ? 'skipped' : undefined),
        )}
        {item('join', 'Who can join')}
        {item('done', 'Done')}
      </ol>
    </nav>
  )
}

function Welcome({
  heading,
  done,
  moviesReady,
  onStart,
  onLater,
}: {
  heading: RefObject<HTMLHeadingElement | null>
  done: number
  moviesReady: boolean
  onStart: () => void
  onLater: () => void
}) {
  const all = done === SETUP_STEPS.length
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold tracking-tight text-fg outline-none">
          {all ? 'Everything’s set up' : 'Set up On Deck'}
        </h1>
        {all ? (
          <p className="text-pretty text-muted">
            All {SETUP_STEPS.length} services have a key and work. The guide can still walk through each one, to replace a key or use your
            own in place of a built-in one.
          </p>
        ) : (
          <>
            <p className="text-pretty text-muted">
              {moviesReady
                ? 'Movies and TV work already. Games, books, scores and prices come'
                : 'Movies, TV, games, books, scores and prices come'}{' '}
              from free outside services, and each needs a key from that service. About{' '}
              {Math.max(5, Math.round(((SETUP_STEPS.length - done) / SETUP_STEPS.length) * 20))} minutes for the rest, and you can stop at
              any point.
            </p>
            <p className="text-sm text-faint">
              {done === 0 ? 'Nothing is set up yet.' : `${done} of ${SETUP_STEPS.length} are set up already; the guide shows each as done.`}{' '}
              Everything here can be changed later in Admin → Services.
            </p>
          </>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onStart} className={primaryButtonClass}>
          {all ? 'Review them' : done === 0 ? 'Set up everything' : 'Set up the rest'}
        </button>
        <button type="button" onClick={onLater} className={buttonClass}>
          {all ? 'Back to Admin' : 'Do it later'}
        </button>
      </div>
    </div>
  )
}

function ServiceStep({
  heading,
  step,
  service,
  canSave,
  fromServices,
  onBack,
  onNext,
  onSkip,
}: {
  heading: RefObject<HTMLHeadingElement | null>
  step: SetupStep
  service: AdminService | undefined
  canSave: boolean
  fromServices: boolean
  onBack?: () => void
  onNext: () => void
  onSkip: () => void
}) {
  const refresh = useRefreshServices()
  const [reply, setReply] = useState<CheckReply | null>(null)
  // TMDB with the built-in key, or a service already set up: the steps and fields wait behind a button.
  const [open, setOpen] = useState(fromServices || !isSetUp(service))
  const opener = useRef<HTMLButtonElement>(null)
  if (!service)
    return (
      <p role="alert" className="text-sm text-bad">
        This service isn’t on the server’s list. Reload the page.
      </p>
    )

  const builtIn = service.source === 'built_in'
  const saved = !!reply?.saved
  const ready = isSetUp(service) || saved
  const status =
    service.source !== 'none' ? (service.status ? STATE[service.status.state] : { text: 'Not tested yet', tone: 'text-muted' }) : null
  const minutes = `About ${step.minutes} minute${step.minutes === 1 ? '' : 's'}`

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold tracking-tight text-fg outline-none">
          {step.title}
        </h1>
        <p className="text-pretty text-muted">{step.why}</p>
        <p className="text-sm text-faint">
          {service.name} · Free · {minutes}
          {step.account && ` · Needs an account at ${step.account}`}
          {service.need === 'optional' && ' · Optional'}
        </p>
      </div>

      {(builtIn || (isSetUp(service) && !saved)) && !open && (
        <div className="space-y-3 rounded-lg border border-line bg-surface p-4">
          <p className="text-sm text-fg">
            {builtIn ? (
              'Using On Deck’s built-in key. Movies and TV are ready.'
            ) : (
              <>
                Set up already{service.last4 && <span className="text-faint"> (••••{service.last4})</span>}.{' '}
                {status && <span className={status.tone}>{status.text}.</span>}
              </>
            )}
          </p>
          {builtIn && (
            <p className="text-sm text-muted">
              Your own key is only worth it if the built-in one stops working, or you’d rather not share one.
            </p>
          )}
          {canSave ? (
            <button ref={opener} type="button" onClick={() => setOpen(true)} className={buttonClass}>
              {builtIn ? 'Use my own key instead' : 'Replace key'}
            </button>
          ) : (
            <p className="text-sm text-faint">Keys can’t be changed here until the server’s install key (APP_SECRET) is set.</p>
          )}
        </div>
      )}

      {open && !saved && (
        <>
          <ol className="space-y-4">
            {step.steps.map((s, i) => (
              <li key={i} className="flex gap-3">
                <span
                  aria-hidden="true"
                  className="flex size-6 shrink-0 items-center justify-center rounded-full border border-line text-xs text-muted tabular-nums"
                >
                  {i + 1}
                </span>
                <div className="min-w-0 space-y-1 pt-0.5">
                  <p className="text-sm text-pretty text-fg">{s.text}</p>
                  {s.link && (
                    <a
                      href={s.link.href}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-sm text-accent-ink hover:underline"
                    >
                      {s.link.label} <ExternalLink className="size-3.5" aria-hidden="true" />
                      <span className="sr-only">(opens in a new tab)</span>
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ol>

          {service.note && <p className="text-sm text-muted">{service.note}</p>}

          {canSave ? (
            <KeyForm
              service={service}
              keyLink={false}
              onDone={(r) => {
                setReply(r)
                void refresh()
              }}
              onCancel={
                isSetUp(service) && !fromServices
                  ? () => {
                      setOpen(false)
                      requestAnimationFrame(() => opener.current?.focus())
                    }
                  : undefined
              }
            />
          ) : (
            <p className="rounded-lg border border-warn/40 bg-warn/10 px-4 py-3 text-sm text-fg">
              Keys can’t be saved yet: the server’s install key (APP_SECRET) isn’t set.
            </p>
          )}
        </>
      )}

      {saved && reply && (
        <p
          role="status"
          // The form it replaces had focus: the result takes it, so the next Tab is Next.
          tabIndex={-1}
          ref={focusSelf}
          className={clsx(
            'rounded-lg border border-line bg-surface p-4 text-sm outline-none',
            reply.state === 'ok' ? 'text-good' : STATE[reply.state].tone,
          )}
        >
          {reply.message}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
        {onBack && !fromServices && (
          <button type="button" onClick={onBack} className={buttonClass}>
            Back
          </button>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          {!ready && !fromServices && (
            <button type="button" onClick={onSkip} className={buttonClass}>
              Skip for now
            </button>
          )}
          {(ready || fromServices) && (
            <button type="button" onClick={onNext} className={ready ? primaryButtonClass : buttonClass}>
              {fromServices ? 'Back to Services' : 'Next'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function Done({
  heading,
  byId,
  onFinish,
  firstRun,
}: {
  heading: RefObject<HTMLHeadingElement | null>
  byId: Map<string, AdminService>
  onFinish: (to: string) => void
  firstRun: boolean
}) {
  const working = SETUP_STEPS.filter((s) => isSetUp(byId.get(s.id)))
  const missing = SETUP_STEPS.filter((s) => !isSetUp(byId.get(s.id)))
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold tracking-tight text-fg outline-none">
          {missing.length ? 'That’s it for now' : 'All set'}
        </h1>
        <p className="text-pretty text-muted">
          {missing.length
            ? 'What’s missing can be set up any time from Admin → Services.'
            : 'Every service is set up. Admin → Services shows whether each keeps working.'}
        </p>
      </div>
      {working.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-medium text-fg">Working</h2>
          <ul className="space-y-1">
            {working.map((s) => (
              <li key={s.id} className="flex items-center gap-2 text-sm text-muted">
                <Check className="size-4 shrink-0 text-good" aria-hidden="true" /> {s.title}
              </li>
            ))}
          </ul>
        </section>
      )}
      {missing.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-medium text-fg">Not set up</h2>
          <ul className="space-y-2">
            {missing.map((s) => (
              <li key={s.id} className="text-sm">
                <span className="text-fg">{s.title}:</span>{' '}
                <span className="text-muted">
                  {s.id === 'tmdb' && byId.get('tmdb')?.source === 'none' ? 'Movie and TV search stays off.' : s.without}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => onFinish(firstRun ? '/welcome' : '/')} className={primaryButtonClass}>
          {firstRun ? 'Next: set up your library' : 'Go to On Deck'}
        </button>
        <button type="button" onClick={() => onFinish('/admin?tab=services')} className={buttonClass}>
          Open Services
        </button>
      </div>
    </div>
  )
}

/** "Finish setting up (3 of 8)" on Admin, while a service is neither set up nor skipped on purpose. */
export function SetupBanner() {
  const { data } = useServices()
  const [progress] = useState(readSetupProgress)
  if (!data) return null
  const byId = new Map(data.services.map((s) => [s.id, s]))
  const done = SETUP_STEPS.filter((s) => isSetUp(byId.get(s.id))).length
  const pending = SETUP_STEPS.find((s) => !isSetUp(byId.get(s.id)) && !progress.skipped.includes(s.id))
  if (!pending) return null
  const started = done > 0 || progress.skipped.length > 0 || !!progress.finishedAt
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-3">
      <p className="text-sm text-fg">
        {started ? 'Finish setting up' : 'Set up On Deck'}{' '}
        <span className="text-muted">
          ({done} of {SETUP_STEPS.length})
        </span>
      </p>
      <Link to={started ? `/admin/setup?step=${pending.id}` : '/admin/setup'} className={primaryButtonClass}>
        {started ? 'Continue' : 'Start the guide'}
      </Link>
    </div>
  )
}

/** Who can join: the same choice as in Admin → Users. */
function JoinStep({ heading, onBack, onNext }: { heading: RefObject<HTMLHeadingElement | null>; onBack: () => void; onNext: () => void }) {
  const { data, isPending, error } = usePeople()
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold tracking-tight text-fg outline-none">
          Who can join
        </h1>
        <p className="text-pretty text-muted">
          Whether other people can make an account here. Invite only suits most installs: you make a link in Admin → Users and send it
          however you like. You can change this any time there.
        </p>
      </div>
      {isPending ? (
        <Loading label="Loading">
          <Bone className="h-24 rounded-lg" />
        </Loading>
      ) : error ? (
        <p role="alert" className="text-sm text-bad">
          {plainError(error, 'Couldn’t load this. Try again.')}
        </p>
      ) : (
        <WhoCanJoin mode={data.signup} canChange={data.canChangeSignup} bare />
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
        <button type="button" onClick={onBack} className={buttonClass}>
          Back
        </button>
        <button type="button" onClick={onNext} className={clsx(primaryButtonClass, 'ml-auto')}>
          Next
        </button>
      </div>
    </div>
  )
}
