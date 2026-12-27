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
  if (!res.ok) throw new Error(await errorText(res))
  const text = await res.text()
  return text ? JSON.parse(text) : null
}

// The backend sends { detail: "plain sentence" }, or a list of field problems
// when a form value is missing or malformed.
async function errorText(res) {
  const text = await res.text()
  try {
    const { detail } = JSON.parse(text)
    if (typeof detail === 'string') return detail
    if (Array.isArray(detail)) {
      return detail.map((d) => `${String(d.loc.at(-1)).replaceAll('_', ' ')}: ${d.msg}`).join('. ')
    }
  } catch {
    // not JSON
  }
  return text || `Something went wrong (${res.status})`
}
