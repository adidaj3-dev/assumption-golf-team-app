import { colors } from '../theme.js'
import { shared } from '../ui.js'

// Shared by the profile pages and the athletic department pages.
// The page sits straight on the photo and holds several cards.
export const ui = {
  page: { maxWidth: 640, margin: '1.25rem auto' },
  card: { ...shared.page, margin: '0 0 0.75rem' },
  h2: { margin: '0 0 0.35rem' },
  h3: { margin: '0 0 0.6rem' },
  muted: { ...shared.muted, margin: 0 },
  error: { ...shared.error, margin: '0.6rem 0 0' },
  back: { ...shared.back, marginBottom: '0.75rem', background: colors.white },
  primaryBtn: shared.smallPrimary,
  secondaryBtn: shared.small,
  textBtn: shared.textButton,
  input: shared.input,
  tabs: { ...shared.segments, marginBottom: '0.75rem', background: colors.white, overflowX: 'auto' },
  tab: { ...shared.segment, flex: '1 0 auto', padding: '0.4rem 0.35rem', background: colors.white },
  tabActive: shared.segmentOn,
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
    fontSize: '1rem',
    color: colors.black,
  },
  rowTitle: shared.rowTitle,
  rowSub: shared.rowSub,
  rowValue: { ...shared.score, whiteSpace: 'nowrap' },
  badge: {
    background: colors.gold,
    color: colors.black,
    borderRadius: '1rem',
    padding: '0.15rem 0.55rem',
    fontSize: '0.75rem',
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
