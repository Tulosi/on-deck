// Key-shop prices (gg.deals) for a self-hosted server: the same job as scripts/keyshop-prices.mjs, which the hosted site
// runs on GitHub because gg.deals doesn't answer Supabase's servers. Here the server asks gg.deals itself (the
// self-host plan assumes it answers), and writes the key-shop columns of the price rows that already exist. It never
// adds rows, so a game can't look freshly priced when it isn't.
import type { DatabaseSync } from 'node:sqlite'

type Fetch = typeof fetch
export interface KeyshopPrice {
  keyshop_price: number | null
  keyshop_low: number | null
  keyshop_url: string | null
}

const num = (v: unknown) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null)

/** One gg.deals request, tried up to 3 times on network errors, timeouts and 5xx; a 4xx (a bad key) fails at once. */
async function fetchRetry(url: string, country: string, doFetch: Fetch, wait: (ms: number) => Promise<void>): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await doFetch(url, { signal: AbortSignal.timeout(20_000) })
      if (res.ok) return res
      const err = new Error(`gg.deals ${res.status} for ${country}`)
      if (res.status < 500) throw Object.assign(err, { final: true })
      throw err
    } catch (err) {
      if ((err as { final?: boolean }).final || attempt >= 3) throw err
      await wait(attempt * 3000)
    }
  }
}

/** gg.deals prices for Steam app ids in one region (100 per request) → Map(appId → key-shop info). */
export async function ggdeals(
  appIds: string[],
  country: string,
  key: string,
  doFetch: Fetch = fetch,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<Map<string, KeyshopPrice>> {
  const out = new Map<string, KeyshopPrice>()
  for (let i = 0; i < appIds.length; i += 100) {
    const ids = appIds.slice(i, i + 100)
    const url = `https://api.gg.deals/v1/prices/by-steam-app-id/?ids=${ids.join(',')}&key=${encodeURIComponent(key)}&region=${country.toLowerCase()}`
    const body = (await (await fetchRetry(url, country, doFetch, wait)).json()) as { data?: Record<string, any> }
    for (const [appId, v] of Object.entries(body.data ?? {})) {
      if (!v) continue
      out.set(appId, {
        keyshop_price: num(v.prices?.currentKeyshops),
        keyshop_low: num(v.prices?.historicalKeyshops),
        keyshop_url: v.url ?? null,
      })
    }
  }
  return out
}

/** Refreshes the key-shop columns of every game price row that has a Steam app id and isn't free. */
export async function refreshKeyshop(
  db: DatabaseSync,
  key: string,
  doFetch: Fetch = fetch,
  wait?: (ms: number) => Promise<void>,
): Promise<{ updated: number; countries: number }> {
  const rows = db
    .prepare(
      `SELECT p.title_id, p.country_code, json_extract(t.external_ids, '$.steam_appid') AS appid
         FROM game_prices p JOIN titles t ON t.id = p.title_id
        WHERE p.is_free = 0 AND json_extract(t.external_ids, '$.steam_appid') IS NOT NULL`,
    )
    .all() as { title_id: string; country_code: string; appid: number | string }[]
  const byCountry = new Map<string, { titleId: string; appId: string }[]>()
  for (const r of rows) {
    const list = byCountry.get(r.country_code) ?? []
    list.push({ titleId: r.title_id, appId: String(r.appid) })
    byCountry.set(r.country_code, list)
  }
  const update = db.prepare(
    'UPDATE game_prices SET keyshop_price = ?, keyshop_low = ?, keyshop_url = ? WHERE title_id = ? AND country_code = ?',
  )
  let updated = 0
  for (const [country, games] of byCountry) {
    const prices = await ggdeals([...new Set(games.map((g) => g.appId))], country, key, doFetch, wait)
    db.exec('BEGIN')
    try {
      for (const g of games) {
        const p = prices.get(g.appId)
        update.run(p?.keyshop_price ?? null, p?.keyshop_low ?? null, p?.keyshop_url ?? null, g.titleId, country)
        updated++
      }
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }
  return { updated, countries: byCountry.size }
}
