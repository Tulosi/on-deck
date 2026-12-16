// The self-host replacement for pg_cron (hosted: supabase/migrations/20261210000000_job_schedule.sql). One timer ticks
// once a minute and starts any job that is due. "Due" comes from the job_runs table, so a restart doesn't run
// everything again, and a server that was off for a day catches up on its first tick. A job never overlaps itself,
// and a failed run is tried again after a third of its interval rather than waiting out all of it.
import type { DatabaseSync } from 'node:sqlite'

export interface Job {
  name: string
  /** How often it should run. */
  everyMs: number
  /** The job writes its own job_runs row (the `daily` function does); otherwise the scheduler records the run. */
  recordsItself?: boolean
  /** Does the work and returns what to log, or null to skip quietly (nothing to do yet, e.g. no key). A throw is a failed run. */
  run(): Promise<Record<string, unknown> | null>
}

export const TICK_MS = 60_000

export interface Scheduler {
  /** Runs whatever is due now and waits for it. Returns the names it started. */
  tick(): Promise<string[]>
  stop(): void
}

export function createScheduler(
  db: DatabaseSync,
  jobs: Job[],
  opts: { now?: () => number; log?: (m: string) => void; startDelayMs?: number } = {},
): Scheduler {
  const now = opts.now ?? Date.now
  const log = opts.log ?? ((m) => console.log(m))
  const running = new Set<string>()
  const lastRun = db.prepare('SELECT ran_at, ok FROM job_runs WHERE job = ? ORDER BY ran_at DESC, id DESC LIMIT 1')
  const record = db.prepare('INSERT INTO job_runs (job, ok, summary) VALUES (?, ?, ?)')

  function due(job: Job): boolean {
    if (running.has(job.name)) return false
    const row = lastRun.get(job.name) as { ran_at: string; ok: number } | undefined
    if (!row) return true
    const wait = row.ok ? job.everyMs : Math.round(job.everyMs / 3)
    return now() - Date.parse(row.ran_at) >= wait
  }

  function write(job: string, ok: boolean, summary: unknown) {
    try {
      record.run(job, ok ? 1 : 0, JSON.stringify(summary))
    } catch (err) {
      log(`Job ${job}: couldn't record the run: ${String(err)}`)
    }
  }

  async function start(job: Job) {
    running.add(job.name)
    try {
      const summary = await job.run()
      if (summary === null) return
      if (!job.recordsItself) write(job.name, true, summary)
      log(`Job ${job.name} done ${JSON.stringify(summary)}`)
    } catch (err) {
      const message = String((err as Error)?.message ?? err).slice(0, 200)
      log(`Job ${job.name} failed: ${message}`)
      write(job.name, false, { error: message })
    } finally {
      running.delete(job.name)
    }
  }

  const tick = async () => {
    const started = jobs.filter(due)
    await Promise.all(started.map(start))
    return started.map((j) => j.name)
  }

  let timer: ReturnType<typeof setInterval> | undefined
  const first = setTimeout(() => {
    void tick()
    timer = setInterval(() => void tick(), TICK_MS)
  }, opts.startDelayMs ?? TICK_MS)
  return {
    tick,
    stop() {
      clearTimeout(first)
      if (timer !== undefined) clearInterval(timer)
    },
  }
}
