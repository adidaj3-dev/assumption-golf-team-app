import { colors } from '../theme.js'
import { shared, tone } from '../ui.js'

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

export const TEAMS = [{ value: 'men', label: 'Men' }, { value: 'women', label: 'Women' }]
export const TEAM_FILTERS = [{ value: 'all', label: 'Both teams' }, ...TEAMS]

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
  page: shared.page,
  heading: { marginBottom: '0.75rem' },
  sectionTitle: shared.sectionTitle,
  muted: { ...shared.muted, margin: '0.4rem 0' },
  error: shared.error,

  choiceRow: { ...shared.segments, flexWrap: 'wrap', marginBottom: '0.75rem' },
  choice: shared.segment,
  choiceActive: shared.segmentOn,

  card: { ...shared.row, borderLeft: `4px solid ${colors.gray}` },
  cardTop: { display: 'flex', justifyContent: 'space-between', gap: '0.75rem', alignItems: 'baseline' },
  cardName: shared.rowTitle,
  cardMeta: shared.rowSub,
  finish: { fontWeight: 700, color: tone('accent', colors.primary), whiteSpace: 'nowrap' },

  field: { display: 'block', marginTop: '0.9rem' },
  fieldLabel: { display: 'block', marginBottom: '0.3rem', fontWeight: 650 },
  input: { ...shared.input, marginTop: 0, minWidth: 0 },
  pair: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.75rem' },
  actions: { display: 'flex', gap: '0.6rem', marginTop: '1.25rem' },
  primaryBtn: { ...shared.primary, flex: 1, width: 'auto', margin: 0 },
  secondaryBtn: { ...shared.secondary, flex: 1, width: 'auto', marginTop: 0 },
  dangerBtn: { ...shared.textButton, color: tone('alert', colors.error) },
  linkBtn: shared.textButton,
}
