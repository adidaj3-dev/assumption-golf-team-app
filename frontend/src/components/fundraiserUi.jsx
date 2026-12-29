import { useState } from 'react'
import { dollars } from '../give/giving.js'
import { Field, ui } from './scheduleUi.jsx'

// Pieces shared by the coach's fundraiser tabs.

export { dollars }

export const nameOf = (data, personId) => data.people.find((p) => p.id === personId)?.name || 'Whole team'

// A form that starts from `initial`. `bind` wires up an input by field name.
export function useForm(initial) {
  const [form, setForm] = useState(initial)
  const set = (changes) => setForm((f) => ({ ...f, ...changes }))
  const bind = (field) => ({ value: form[field] ?? '', onChange: (e) => set({ [field]: e.target.value }), style: ui.input })
  return { form, set, bind }
}

// Runs a save once at a time, so a double tap can't record a gift twice.
export function useSaving() {
  const [saving, setSaving] = useState(false)
  async function run(save) {
    if (saving) return null
    setSaving(true)
    try {
      return await save()
    } finally {
      setSaving(false)
    }
  }
  return [saving, run]
}

export function PersonSelect({ data, team = 'Whole team', onlyPlayers, value, onChange }) {
  const people = data.people.filter((p) => !onlyPlayers || p.kind === 'player')
  return (
    <select style={ui.input} value={value || ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{team}</option>
      {people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.hidden ? ' (hidden)' : ''}</option>)}
    </select>
  )
}

export function MoneyField({ label, required, ...input }) {
  return (
    <Field label={label}>
      <input type="number" inputMode="decimal" step="0.01" min="0.01" required={required} {...input} />
    </Field>
  )
}

export function Check({ label, checked, onChange }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: '0.7rem', minHeight: 48, fontWeight: 650 }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ width: 22, height: 22, flexShrink: 0 }} />
      {label}
    </label>
  )
}
