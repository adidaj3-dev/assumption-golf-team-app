import { colors, fonts } from '../theme.js'

// Shared by the profile pages and the athletic department pages.
export const ui = {
  page: {
    fontFamily: fonts.body,
    maxWidth: 640,
    margin: '1.25rem auto',
    padding: '0 0.75rem 2rem',
    boxSizing: 'border-box',
  },
  card: {
    background: colors.white,
    borderRadius: '1rem',
    padding: '1.1rem',
    marginBottom: '0.9rem',
    boxShadow: '0 4px 18px rgba(0,20,45,0.18)',
  },
  h2: { margin: '0 0 0.35rem' },
  h3: { margin: '0 0 0.6rem', fontSize: '1.05rem' },
  muted: { color: colors.textMuted, fontSize: '0.88rem', margin: 0 },
  error: { color: colors.error, fontSize: '0.9rem', margin: '0.6rem 0 0' },
  back: {
    background: 'rgba(255,255,255,0.14)',
    color: colors.white,
    border: 'none',
    borderRadius: '2rem',
    padding: '0.55rem 1rem',
    fontSize: '0.9rem',
    marginBottom: '0.8rem',
  },
  primaryBtn: {
    background: colors.primary,
    color: colors.white,
    border: 'none',
    borderRadius: '0.7rem',
    padding: '0.75rem 1.1rem',
    fontSize: '0.95rem',
    fontWeight: 600,
  },
  secondaryBtn: {
    background: colors.grayLight,
    color: colors.primary,
    border: 'none',
    borderRadius: '0.7rem',
    padding: '0.75rem 1.1rem',
    fontSize: '0.95rem',
    fontWeight: 600,
  },
  textBtn: {
    background: 'none',
    border: 'none',
    color: colors.textMuted,
    textDecoration: 'underline',
    fontSize: '0.8rem',
    padding: '0.4rem 0',
  },
  input: {
    width: '100%',
    boxSizing: 'border-box',
    padding: '0.7rem',
    fontSize: '1rem', // under 16px makes iPhones zoom in on focus
    fontFamily: 'inherit',
    border: `1px solid ${colors.gray}`,
    borderRadius: '0.6rem',
  },
  tabs: {
    display: 'flex',
    gap: '0.4rem',
    overflowX: 'auto',
    marginBottom: '0.9rem',
    paddingBottom: '0.15rem',
  },
  tab: {
    flexShrink: 0,
    background: 'rgba(255,255,255,0.14)',
    color: colors.white,
    border: 'none',
    borderRadius: '2rem',
    padding: '0.6rem 1rem',
    fontSize: '0.9rem',
    fontWeight: 600,
  },
  tabActive: { background: colors.white, color: colors.primary },
  row: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '0.75rem',
    width: '100%',
    textAlign: 'left',
    background: 'none',
    border: 'none',
    borderTop: `1px solid ${colors.grayLight}`,
    padding: '0.8rem 0',
    fontSize: '0.95rem',
    color: colors.black,
  },
  rowTitle: { fontWeight: 600 },
  rowSub: { fontSize: '0.8rem', color: colors.textMuted, marginTop: '0.15rem' },
  rowValue: { fontSize: '1.2rem', fontWeight: 700, color: colors.primary, whiteSpace: 'nowrap' },
  badge: {
    background: colors.gold,
    color: colors.black,
    borderRadius: '1rem',
    padding: '0.15rem 0.55rem',
    fontSize: '0.72rem',
    fontWeight: 700,
  },
}

export function toPar(n) {
  if (n == null) return '—'
  if (n === 0) return 'E'
  return n > 0 ? `+${n}` : `${n}`
}

export function shortDate(value) {
  // A bare YYYY-MM-DD is a calendar day, not midnight in London.
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : new Date(value)
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}
