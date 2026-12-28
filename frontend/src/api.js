import { supabase } from './supabaseClient.js'

const API_BASE = import.meta.env.VITE_API_BASE

async function request(path, options = {}) {
  let res
  try {
    res = await fetch(`${API_BASE}${path}`, options)
  } catch {
    throw new Error("Can't reach the server. Check your connection and try again.")
  }
  const text = await res.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    // not JSON: handled by the status check below
  }
  if (!res.ok) {
    const error = new Error(errorText(data?.detail))
    error.status = res.status
    throw error
  }
  return data
}

// The backend sends { detail: "plain sentence" }, or a list of field problems
// when a form value is missing or malformed.
function errorText(detail) {
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    return detail.map((d) => `${String(d.loc.at(-1)).replaceAll('_', ' ')}: ${d.msg}`).join('. ')
  }
  return 'Something went wrong. Please try again.'
}

// Calls the backend as whoever is signed in. `body` is a plain object.
export async function api(path, { method = 'GET', body } = {}) {
  const { data } = await supabase.auth.getSession()
  return request(path, {
    method,
    headers: {
      Authorization: `Bearer ${data.session?.access_token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
}

// The same calls through the athletic department link, with no sign-in. The
// server only answers reads there, plus booking open bay time. Paths match the
// signed-in ones so both can share components.
export function athleticsApi(token) {
  return (path, { method = 'GET', body } = {}) => request(`/public/athletics/${encodeURIComponent(token)}${path}`, {
    method,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  })
}
