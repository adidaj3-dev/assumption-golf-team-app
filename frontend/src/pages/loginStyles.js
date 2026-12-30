import { colors } from '../theme.js'

// Shared by the sign-in and new password screens. The layout is in login.css.
export const loginStyles = {
  brandRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.7rem',
    marginBottom: '0.6rem',
  },
  seal: { width: 38, height: 38, objectFit: 'contain', flexShrink: 0 },
  eyebrow: {
    color: colors.textMuted,
    fontSize: '0.65rem',
    fontWeight: 700,
    letterSpacing: '0.09em',
  },
  heading: { margin: '0.15rem 0 0', fontSize: '1.15rem' },
  label: { display: 'block', marginTop: '0.55rem', fontSize: '0.9rem', fontWeight: 600, color: colors.black },
  input: {
    width: '100%',
    padding: '0.55rem 0.7rem',
    fontSize: '1rem', // any smaller and iPhones zoom in on the box
    marginTop: '0.2rem',
    boxSizing: 'border-box',
    border: `1px solid ${colors.gray}`,
    borderRadius: '0.4rem',
  },
  button: {
    width: '100%',
    padding: '0.7rem',
    marginTop: '0.85rem',
    background: colors.primary,
    color: colors.white,
    border: 'none',
    borderRadius: '0.5rem',
    fontSize: '1rem',
    fontWeight: 600,
  },
  linkBtn: {
    padding: '0.55rem 0',
    margin: '0 auto',
    background: 'none',
    border: 'none',
    color: colors.primary,
    textDecoration: 'underline',
    fontSize: '0.875rem',
  },
  error: { color: colors.error, marginTop: '0.75rem' },
}
