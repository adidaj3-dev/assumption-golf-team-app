import { colors } from '../theme.js'

// Building blocks shared by the season calendar and the tournament pages.

export function Choice({ options, value, onChange, label }) {
  return (
    <div style={ui.choiceRow} role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          style={{ ...ui.choice, ...(o.value === value ? ui.choiceActive : {}) }}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function SeasonPicker({ seasons, season, onPick }) {
  if (seasons.length < 2) return null
  return (
    <Choice
      label="Season"
      options={seasons.map((s) => ({ value: s.id, label: s.name }))}
      value={season?.id}
      onChange={onPick}
    />
  )
}

export const TEAM_FILTERS = [
  { value: 'all', label: 'Both teams' },
  { value: 'men', label: 'Men' },
  { value: 'women', label: 'Women' },
]

export function Field({ label, children }) {
  return (
    <label style={ui.field}>
      <span style={ui.fieldLabel}>{label}</span>
      {children}
    </label>
  )
}

export function FormActions({ saving, saveLabel, onCancel }) {
  return (
    <div style={ui.actions}>
      <button type="submit" style={ui.primaryBtn} disabled={saving}>{saving ? 'Saving…' : saveLabel}</button>
      <button type="button" style={ui.secondaryBtn} onClick={onCancel} disabled={saving}>Cancel</button>
    </div>
  )
}

export const ui = {
  page: {
    padding: '1.25rem',
    maxWidth: 560,
    margin: '1.5rem auto',
    background: colors.white,
    borderRadius: '1rem',
    boxShadow: '0 2px 10px rgba(0,0,0,0.06)',
  },
  heading: { marginBottom: '0.75rem' },
  sectionTitle: { margin: '1.5rem 0 0.6rem', fontSize: '1.1rem' },
  muted: { color: colors.textMuted, margin: '0.4rem 0', lineHeight: 1.45 },
  error: { color: colors.error, margin: '0.75rem 0' },

  choiceRow: {
    display: 'flex',
    gap: '0.25rem',
    padding: '0.25rem',
    marginBottom: '0.75rem',
    background: colors.grayLight,
    borderRadius: '0.7rem',
  },
  choice: {
    flex: 1,
    minHeight: 40,
    padding: '0.4rem 0.5rem',
    border: 'none',
    borderRadius: '0.5rem',
    background: 'transparent',
    color: colors.textMuted,
    fontSize: '0.9rem',
    fontWeight: 600,
  },
  choiceActive: { background: colors.white, color: colors.primary, boxShadow: '0 1px 3px rgba(0,0,0,0.15)' },

  card: {
    display: 'block',
    width: '100%',
    textAlign: 'left',
    padding: '0.85rem 1rem',
    marginBottom: '0.5rem',
    background: colors.grayLight,
    color: colors.black,
    border: 'none',
    borderLeft: `4px solid ${colors.gray}`,
    borderRadius: '0.6rem',
    fontSize: '1rem',
  },
  cardTop: { display: 'flex', justifyContent: 'space-between', gap: '0.75rem', alignItems: 'baseline' },
  cardName: { fontWeight: 700 },
  cardMeta: { fontSize: '0.87rem', color: colors.textMuted, marginTop: '0.2rem', lineHeight: 1.4 },
  finish: { fontWeight: 700, color: colors.primary, whiteSpace: 'nowrap' },

  field: { display: 'block', marginTop: '0.9rem' },
  fieldLabel: { display: 'block', fontWeight: 600, marginBottom: '0.3rem', fontSize: '0.92rem' },
  input: {
    width: '100%',
    minHeight: 46,
    padding: '0.6rem 0.7rem',
    fontSize: '1rem',
    border: `1px solid ${colors.gray}`,
    borderRadius: '0.5rem',
    background: colors.white,
    fontFamily: 'inherit',
  },
  pair: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' },
  actions: { display: 'flex', gap: '0.6rem', marginTop: '1.25rem' },
  primaryBtn: {
    flex: 1,
    minHeight: 46,
    padding: '0.6rem 1rem',
    background: colors.primary,
    color: colors.white,
    border: 'none',
    borderRadius: '0.6rem',
    fontSize: '1rem',
    fontWeight: 600,
  },
  secondaryBtn: {
    flex: 1,
    minHeight: 46,
    padding: '0.6rem 1rem',
    background: colors.white,
    color: colors.primary,
    border: `1px solid ${colors.primary}`,
    borderRadius: '0.6rem',
    fontSize: '1rem',
    fontWeight: 600,
  },
  dangerBtn: {
    minHeight: 44,
    padding: '0.4rem 0',
    background: 'none',
    border: 'none',
    color: colors.error,
    fontSize: '0.95rem',
    textDecoration: 'underline',
  },
  linkBtn: {
    display: 'inline-block',
    minHeight: 44,
    padding: '0.4rem 0',
    background: 'none',
    border: 'none',
    color: colors.primary,
    fontSize: '0.95rem',
    textDecoration: 'underline',
  },
}
