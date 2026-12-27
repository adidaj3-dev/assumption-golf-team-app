// Assumption University / Greyhounds Athletics brand colors,
// pulled from the official athletics brand guidelines (PMS 301 blue).
// Real logo + conference assets live in /public/branding (see LOGO_URL,
// SEAL_URL, NE10_URL below) — swap the files there to update branding
// anywhere in the app.

export const colors = {
  primary: '#004b87',      // Assumption Blue (PMS 301)
  primaryDark: '#00325c',
  gray: '#b6bfc5',         // Assumption Cool Gray
  grayLight: '#eef1f5',
  black: '#111111',
  white: '#ffffff',
  textMuted: '#5a6672',
  error: '#b00020',
  gold: '#d4af37',         // accent for "LIVE"/highlight tags on dark banners
  scoreUnder: '#c8102e',   // PGA-style red for under-par scores
}

export const fonts = {
  heading: "'Archivo Variable', system-ui, sans-serif",
  body: "'Archivo Variable', system-ui, -apple-system, 'Segoe UI', sans-serif",
}

// Real Assumption + NE10 assets (dropped into /public/branding).
export const LOGO_URL = '/branding/assumption-wordmark.webp'
export const SEAL_URL = '/branding/assumption-seal.png'
export const NE10_URL = '/branding/ne10-logo.jpg'
export const NE10_CHAMPIONSHIP_URL = '/branding/ne10-championship.jpg'

// The photos behind the app (files in /public/photos). `position` keeps the
// player in frame when a phone crops the sides off.
const photo = (name, position) => ({ url: `/photos/${name}.webp`, position })
export const PHOTOS = {
  campus: photo('campus', '48% 50%'),
  yardageBook: photo('yardage-book', '8% 50%'),
  teeShot: photo('tee-shot', '39% 50%'),
  readingPutt: photo('reading-putt', '51% 50%'),
  fullSwing: photo('full-swing', '57% 50%'),
  followThrough: photo('follow-through', '45% 50%'),
  carryingBag: photo('carrying-bag', '48% 50%'),
  teamWin: photo('team-win', '50% 50%'),
}
