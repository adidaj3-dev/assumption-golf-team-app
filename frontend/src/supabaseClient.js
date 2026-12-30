import { createClient } from '@supabase/supabase-js'

// These are safe to expose in frontend code — they're the public anon key,
// restricted by the Row Level Security policies defined in schema.sql.
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

// Opened from a "forgot password" email? The client clears the address as it
// starts, so read it first. An old or used link carries an error instead.
const arrival = new URLSearchParams(window.location.hash.slice(1))
export const openedFromReset = arrival.get('type') === 'recovery'
export const linkError = arrival.has('error_code')

export const supabase = createClient(supabaseUrl, supabaseAnonKey)
