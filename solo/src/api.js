// The server lives in solo/supabase/functions/golf.
const SERVER = 'https://ltybczaxrvuyuamdpfab.supabase.co/functions/v1/golf'

export class ApiError extends Error {
  constructor(message, status) {
    super(message)
    this.status = status // 0 when there was no answer at all
  }
}

export async function callServer(code, action, body = {}) {
  let res
  try {
    res = await fetch(SERVER, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Access-Code': code },
      body: JSON.stringify({ ...body, action }),
    })
  } catch {
    throw new ApiError('No connection. Check your signal and try again.', 0)
  }
  const data = await res.json().catch(() => null)
  if (!res.ok || !data) throw new ApiError(data?.error || 'Something went wrong. Please try again.', res.status)
  return data
}
