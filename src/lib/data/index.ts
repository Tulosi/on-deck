// The app's one door to its data. Null while no backend is configured (the sample-data preview), like `supabase`.
import { isSelfHosted, recoveryTokens, requestPasswordReset, supabase } from '../supabase'
import { createRemoteAuth, createRemoteFunctions } from './remoteAuth'
import { createRemoteData } from './remoteDriver'
import { createSupabaseData } from './supabaseDriver'
import type { DataLayer } from './types'

function create(): DataLayer | null {
  if (supabase) return createSupabaseData(supabase, requestPasswordReset, recoveryTokens)
  if (isSelfHosted) {
    // The container answers on the page's own address; a call that finds the session gone signs the page out.
    const auth = createRemoteAuth()
    return createRemoteData(auth, createRemoteFunctions(), { onSignedOut: auth.notifySignedOut })
  }
  return null
}

export const data: DataLayer | null = create()
export type { DataLayer } from './types'
