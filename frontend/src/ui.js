import { colors } from './theme.js'

// The shared look of every page: one white card holding headings, light rows
// and rounded buttons. Pages use these instead of defining their own.
//
// A page with className="on-photo" drops the white card: its text and rows sit
// straight on the backdrop. The var() names below are what shell.css changes.

const INK = '#4a5866' // secondary text, readable on both white and light rows
const ARROW = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='18' height='18' fill='none' stroke='%23004b87' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 3l6 6-6 6'/%3E%3C/svg%3E\")"

// The color to use on a white card, unless the page is on a photo.
export const tone = (name, onCard) => `var(--${name}, ${onCard})`

const button = {
  minHeight: 50,
  padding: '0.7rem 1.1rem',
  border: 'none',
  borderRadius: '0.8rem',
  fontSize: '1.05rem',
  fontWeight: 650,
}
const small = { ...button, minHeight: 42, padding: '0.4rem 0.9rem', borderRadius: '0.7rem', fontSize: '0.92rem' }

const row = {
  display: 'block',
  width: '100%',
  padding: '0.9rem 1rem',
  marginBottom: '0.6rem',
  border: 'none',
  borderRadius: '0.9rem',
  background: tone('row', colors.grayLight),
  color: tone('ink', colors.primaryDark),
  fontSize: '1rem',
  textAlign: 'left',
}

export const shared = {
  page: {
    maxWidth: 640,
    margin: '1.25rem auto',
    padding: '1.25rem',
    background: tone('page', colors.white),
    borderRadius: '1.1rem',
  },
  lead: { margin: '0 0 1rem', color: tone('ink-soft', INK), lineHeight: 1.45 },
  sectionTitle: { margin: '1.75rem 0 0.6rem' },
  muted: { color: tone('ink-soft', INK), fontSize: '0.95rem', lineHeight: 1.45 },
  error: { margin: '0.75rem 0', color: tone('alert', colors.error) },
  success: { margin: '0.75rem 0', color: '#1b6e2f', fontWeight: 600 },

  primary: { ...button, width: '100%', margin: '1.25rem 0 0.6rem', background: colors.primary, color: colors.white },
  secondary: { ...button, width: '100%', marginTop: '0.75rem', background: colors.grayLight, color: colors.primary },
  small: { ...small, background: colors.grayLight, color: colors.primary },
  smallPrimary: { ...small, background: colors.primary, color: colors.white },
  smallDanger: { ...small, flexShrink: 0, background: '#fdecea', color: colors.error },
  back: { ...small, display: 'block', width: 'fit-content', marginBottom: '1rem', background: tone('row', colors.grayLight), color: tone('accent', colors.primary) },
  textButton: {
    minHeight: 44, padding: '0.4rem 0', border: 'none', background: 'none',
    color: tone('accent', colors.primary), fontSize: '0.95rem', fontWeight: 600, textAlign: 'left',
  },

  // A light row. `link` is a row that opens something, marked with an arrow.
  row,
  link: {
    ...row,
    paddingRight: '2.75rem',
    backgroundImage: tone('arrow', ARROW),
    backgroundRepeat: 'no-repeat',
    backgroundPosition: 'right 1rem center',
  },
  rowTitle: { color: tone('ink', colors.primaryDark), fontSize: '1.05rem', fontWeight: 700 },
  rowSub: { marginTop: '0.15rem', color: tone('ink-soft', INK), fontSize: '0.88rem', lineHeight: 1.4 },
  score: { color: tone('accent', colors.primary), fontSize: '1.35rem', fontWeight: 750, fontVariantNumeric: 'tabular-nums' },

  stat: { padding: '1rem 0.5rem', borderRadius: '0.9rem', background: colors.grayLight, textAlign: 'center' },
  statValue: { color: colors.primary, fontSize: '1.8rem', fontStretch: '85%', fontWeight: 750, lineHeight: 1.1 },
  statLabel: { marginTop: '0.25rem', color: INK, fontSize: '0.82rem' },

  label: { display: 'block', marginTop: '1rem', fontWeight: 650 },
  input: {
    width: '100%', minHeight: 50, marginTop: '0.3rem', padding: '0.6rem 0.8rem',
    border: `1px solid ${colors.gray}`, borderRadius: '0.8rem', background: colors.white, fontSize: '1.05rem',
  },

  segments: { display: 'flex', gap: '0.25rem', padding: '0.25rem', borderRadius: '0.9rem', background: tone('row', colors.grayLight) },
  segment: {
    flex: 1, minHeight: 42, padding: '0.4rem 0.5rem', border: 'none', borderRadius: '0.7rem',
    background: 'transparent', color: tone('ink', colors.primary), fontSize: '0.95rem', fontWeight: 650,
  },
  segmentOn: { background: tone('picked', colors.primary), color: tone('picked-ink', colors.white) },
}
