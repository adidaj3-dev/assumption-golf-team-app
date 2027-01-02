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

// The Pre22ure Program's logos. To swap one, replace its file and keep the name.
// 1 and 3 are for white, 2 and 6 for Assumption Blue. 1 and 2 are the plain word, 3 and 6 the golf ball.
export const PROGRAM_LOGOS = {
  word: '/program/logo-1.webp', wordOnBlue: '/program/logo-2.webp',
  ball: '/program/logo-3.webp', ballOnBlue: '/program/logo-6.webp',
}

// The photos behind the app (files in /public/photos). `position` keeps the
// player in frame when a phone crops the sides off.
const photo = (name, position) => ({ url: `/photos/${name}.webp`, position })
export const PHOTOS = {
  campus: photo('campus', '48% 50%'),
  yardageBook: { ...photo('yardage-book', '8% 50%'), wide: true },
  teeShot: { ...photo('tee-shot', '39% 50%'), wide: true },
  readingPutt: { ...photo('reading-putt', '51% 50%'), wide: true },
  fullSwing: { ...photo('full-swing', '57% 50%'), wide: true },
  womensFinish: { ...photo('womens-finish', '60% 40%'), group: true },
  womensFinishFull: photo('womens-finish', '60% 40%'), // behind the calendar, which needs the whole page
  carryingBag: photo('carrying-bag', '48% 50%'),
  puttingGreen: photo('putting-green', '40% 50%'),
  // Phones show `group` and `wide` (16:9) pictures whole at the top, so nobody is cut off.
  mensTeam: { ...photo('mens-team', '50% 45%'), group: true },
  womensTeam: { ...photo('womens-team', '60% 50%'), group: true },
  mensWarmup: { ...photo('mens-warmup', '60% 50%'), group: true },
  mensRange: photo('mens-range', '40% 40%'),
  mensSim: photo('mens-sim', '45% 35%'),
  womensSim: photo('womens-sim', '30% 35%'),
  womensBunker: { ...photo('womens-bunker', '50% 50%'), wide: true },
  womensDrive: { ...photo('womens-drive', '53% 50%'), wide: true },
}
