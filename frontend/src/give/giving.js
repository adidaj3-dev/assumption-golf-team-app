// Plain helpers for the fundraiser page.

const API_BASE = import.meta.env.VITE_API_BASE

// The address is /give/<campaign>/<person>, and a draft adds ?preview=<key>.
export function readAddress({ pathname, search }) {
  const [, , campaign = '', person = ''] = pathname.split('/')
  return { campaign, person, preview: new URLSearchParams(search).get('preview') || '' }
}

export async function loadCampaign(campaign, preview) {
  const query = preview ? `?preview=${encodeURIComponent(preview)}` : ''
  const res = await fetch(`${API_BASE}/public/campaigns/${encodeURIComponent(campaign)}${query}`)
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

export function shareLink(campaign, preview, person) {
  const path = `/give/${campaign.slug}${person ? `/${person.slug}` : ''}`
  // The plain link doesn't open until the page is live, so a draft shares its preview.
  const query = campaign.status === 'draft' && preview ? `?preview=${encodeURIComponent(preview)}` : ''
  return `${window.location.origin}${path}${query}`
}

export function dollars(n) {
  return Number(n).toLocaleString('en-US', {
    style: 'currency', currency: 'USD', minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2,
  })
}

// What the donor types in the giving page's comment box, so the gift can be
// credited to the right player.
export const creditLine = (person) => (person ? `Golf - ${person.name}` : 'Golf - Team')

export function givingLink(campaign, person) {
  if (!campaign.giving_url) return null
  const url = new URL(campaign.giving_url)
  if (campaign.giving_param) url.searchParams.set(campaign.giving_param, creditLine(person))
  return url.href
}

export function mailto(address, subject, body = '') {
  return `mailto:${address}?subject=${encodeURIComponent(subject)}${body ? `&body=${encodeURIComponent(body)}` : ''}`
}

// Whole days from today to a YYYY-MM-DD date, on the visitor's own calendar.
export function daysUntil(day, now = new Date()) {
  const [y, m, d] = day.split('-').map(Number)
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000)
}

export const lines = (text) => (text || '').split('\n').map((l) => l.trim()).filter(Boolean)

// How to show a video link: YouTube and Vimeo in their players, a video file
// in the phone's own. Anything else opens in a new tab.
export function videoSource(link) {
  let url
  try { url = new URL(link) } catch { return null }
  const host = url.hostname.replace(/^(www|m)\./, '')
  const youtube = host === 'youtu.be'
    ? url.pathname.slice(1)
    : host === 'youtube.com' && (url.searchParams.get('v') || url.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1])
  if (youtube && /^[\w-]{6,}$/.test(youtube)) {
    return {
      type: 'frame',
      src: `https://www.youtube-nocookie.com/embed/${youtube}?autoplay=1&playsinline=1&rel=0`,
      poster: `https://i.ytimg.com/vi/${youtube}/hqdefault.jpg`,
    }
  }
  // An unlisted Vimeo link carries a second code: vimeo.com/<id>/<code>
  const vimeo = host === 'vimeo.com' && url.pathname.match(/^\/(\d+)(?:\/(\w+))?/)
  if (vimeo) return { type: 'frame', src: `https://player.vimeo.com/video/${vimeo[1]}?autoplay=1${vimeo[2] ? `&h=${vimeo[2]}` : ''}` }
  if (/\.(mp4|mov|m4v|webm)$/i.test(url.pathname)) return { type: 'file', src: url.href }
  return { type: 'link', src: url.href }
}
