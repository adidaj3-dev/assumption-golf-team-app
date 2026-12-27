import { supabase } from './supabaseClient.js'

const API_BASE = import.meta.env.VITE_API_BASE

// Calls the backend as whoever is signed in.
export async function api(path, options = {}) {
  const { data } = await supabase.auth.getSession()
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${data.session?.access_token}`,
      ...options.headers,
    },
  })
  if (!res.ok) throw new Error(await res.text())
  const text = await res.text()
  return text ? JSON.parse(text) : null
}
