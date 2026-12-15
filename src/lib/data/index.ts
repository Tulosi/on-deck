// The app's one door to its data. Null while no backend is configured (the sample-data preview), like `supabase`.
import { requestPasswordReset, supabase } from '../supabase'
import { createSupabaseData } from './supabaseDriver'
import type { DataLayer } from './types'

export const data: DataLayer | null = supabase ? createSupabaseData(supabase, requestPasswordReset) : null
export type { DataLayer } from './types'
