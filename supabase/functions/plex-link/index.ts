// Links a user's Plex account with Plex's PIN sign-in (the user signs in on app.plex.tv, never here).
//   POST { action: 'start' }        → { pinId, authUrl }  — open authUrl in a new window
//   POST { action: 'check', pinId } → { linked, username } — poll until linked
//   POST { action: 'status' }       → { linked, username }
//   POST { action: 'servers' }      → { servers: [{ name, owned }] } — the Plex servers this account can use (for Settings)
//   POST { action: 'unlink' }       → { linked: false }
// Caller must be signed in. The Plex token is stored server-side only (user_integrations).
import { admin, HttpError, json, requireUser, serve } from '../_shared/http.ts'
import { plexHeaders, PLEX_PRODUCT } from '../_shared/plex.ts'

serve(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'method_not_allowed')
  const user = await requireUser(req)
  // Plex ties a PIN to the client id that created it, so another user can't claim someone else's PIN.
  const clientId = `on-deck-${user.id}`
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null

  switch (body?.action) {
    case 'start': {
      const res = await fetch('https://plex.tv/api/v2/pins?strong=true', {
        method: 'POST',
        headers: plexHeaders(clientId),
      })
      if (!res.ok) throw new HttpError(502, 'plex_unreachable')
      const pin = await res.json()
      const params = new URLSearchParams({
        clientID: clientId,
        code: pin.code,
        'context[device][product]': PLEX_PRODUCT,
      })
      return json({ pinId: pin.id, authUrl: `https://app.plex.tv/auth#?${params}` })
    }

    case 'check': {
      const pinId = Number(body.pinId)
      if (!Number.isInteger(pinId) || pinId <= 0) throw new HttpError(400, 'bad_pin')
      const res = await fetch(`https://plex.tv/api/v2/pins/${pinId}`, { headers: plexHeaders(clientId) })
      if (res.status === 404) throw new HttpError(410, 'pin_expired')
      if (!res.ok) throw new HttpError(502, 'plex_unreachable')
      const pin = await res.json()
      if (!pin.authToken) return json({ linked: false })

      const me = await fetch('https://plex.tv/api/v2/user', { headers: plexHeaders(clientId, pin.authToken) })
      const username = me.ok ? ((await me.json()).username ?? null) : null
      const { error } = await admin().from('user_integrations').upsert({
        user_id: user.id,
        plex_token: pin.authToken,
        plex_username: username,
        linked_at: new Date().toISOString(),
      })
      if (error) throw new HttpError(500, 'save_failed')
      return json({ linked: true, username })
    }

    case 'status': {
      const { data } = await admin()
        .from('user_integrations')
        .select('plex_token, plex_username')
        .eq('user_id', user.id)
        .maybeSingle()
      return json({ linked: !!data?.plex_token, username: data?.plex_username ?? null })
    }

    case 'servers': {
      const { data } = await admin().from('user_integrations').select('plex_token').eq('user_id', user.id).maybeSingle()
      if (!data?.plex_token) return json({ servers: [] })
      const res = await fetch('https://plex.tv/api/v2/resources', {
        headers: plexHeaders(clientId, data.plex_token),
        signal: AbortSignal.timeout(8000),
      }).catch(() => null)
      if (res?.status === 401) throw new HttpError(401, 'plex_token_invalid')
      if (!res?.ok) throw new HttpError(502, 'plex_unreachable')
      const list = (await res.json()) as Record<string, unknown>[]
      const servers = list
        .filter((r) => String(r.provides ?? '').includes('server'))
        .map((r) => ({ name: String(r.name ?? 'Plex'), owned: r.owned === true }))
      return json({ servers })
    }

    case 'unlink': {
      // Only the Plex columns: the same row holds the Jellyfin link.
      const { error } = await admin()
        .from('user_integrations')
        .update({ plex_token: null, plex_username: null })
        .eq('user_id', user.id)
      if (error) throw new HttpError(500, 'save_failed')
      return json({ linked: false })
    }
  }
  throw new HttpError(400, 'unknown_action')
})
