import { useEffect, useState } from 'react'
import { api } from '../api.js'
import { shared } from '../ui.js'
import { numberOrNull, schoolYear, yearName } from './coachUi.jsx'
import { useSaving } from './fundraiserUi.jsx'
import { Field, TEAMS, ui } from './scheduleUi.jsx'

const number = { type: 'number', inputMode: 'decimal', min: 0, step: 'any', style: ui.input }

// The coach's own numbers. They are saved in the database and nowhere else.
export default function CoachSettings({ run }) {
  const [form, setForm] = useState(null)
  const [saved, setSaved] = useState(false)
  const [saving, once] = useSaving()
  useEffect(() => { run(() => api('/assistant/settings')).then(setForm) }, [run])
  if (!form) return <p style={ui.muted}>Loading…</p>

  const change = (changes) => { setSaved(false); setForm((f) => ({ ...f, ...changes })) }
  const team = (name, changes) => change({ [name]: { ...form[name], ...changes } })
  const classes = Array.from({ length: 5 }, (_, i) => schoolYear() + 1 + i)
  const wanted = (name, year) => form[name].targets.find((t) => t.year === year)?.count ?? ''
  const setWanted = (name, year, count) => team(name, {
    targets: [...form[name].targets.filter((t) => t.year !== year), ...(count === '' ? [] : [{ year, count: Number(count) }])].sort((a, b) => a.year - b.year),
  })

  async function submit(e) {
    e.preventDefault()
    const clean = (t) => ({ ...t, athletic_budget: numberOrNull(t.athletic_budget), junior_strokes: Number(t.junior_strokes || 0), scholarship_limit: Number(t.scholarship_limit) })
    const body = {
      men: clean(form.men), women: clean(form.women), cost: Number(form.cost), cost_year: form.cost_year, cost_growth: Number(form.cost_growth || 0),
    }
    const answer = await once(() => run(() => api('/assistant/settings', { method: 'PUT', body })))
    if (answer) { setForm(answer); setSaved(true) }
  }

  return (
    <form onSubmit={submit}>
      {TEAMS.map(({ value: name, label }) => (
        <fieldset key={name} style={{ margin: 0, padding: 0, border: 'none' }}>
          <legend style={{ padding: '1.25rem 0 0', fontSize: '1.15rem', fontWeight: 700 }}>{label}</legend>
          <div style={ui.pair}>
            <Field label="Athletic aid to give">
              <input {...number} value={form[name].athletic_budget ?? ''} onChange={(e) => team(name, { athletic_budget: e.target.value })} placeholder="Dollars a year" />
            </Field>
            <Field label="Full scholarship limit">
              <input {...number} required value={form[name].scholarship_limit} onChange={(e) => team(name, { scholarship_limit: e.target.value })} />
            </Field>
          </div>
          <Field label="Strokes to add to junior scores">
            <input {...number} max={15} value={form[name].junior_strokes} onChange={(e) => team(name, { junior_strokes: e.target.value })} />
          </Field>
          <p style={ui.muted}>Junior courses are often set up shorter. 0 takes junior scores as they are.</p>
          <div style={ui.fieldLabel}>Players wanted in each class</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: '0.5rem' }}>
            {classes.map((year) => (
              <label key={year} style={{ textAlign: 'center' }}>
                <span style={ui.cardMeta}>{year}</span>
                <input {...number} step={1} max={20} aria-label={`${label}, class of ${year}`} style={{ ...ui.input, padding: '0.4rem', textAlign: 'center' }}
                  value={wanted(name, year)} onChange={(e) => setWanted(name, year, e.target.value)} />
              </label>
            ))}
          </div>
        </fieldset>
      ))}

      <h3 style={ui.sectionTitle}>What a year costs</h3>
      <div style={ui.pair}>
        <Field label={`Full cost, ${yearName(form.cost_year)}`}><input {...number} required value={form.cost} onChange={(e) => change({ cost: e.target.value })} /></Field>
        <Field label="Rises each year, %"><input {...number} max={20} value={form.cost_growth} onChange={(e) => change({ cost_growth: e.target.value })} /></Field>
      </div>
      <p style={ui.muted}>This starts at Assumption's published 2027-28 figure for a new student living on campus. Later years are a guess from the rise. You can leave these as they are.</p>

      <button style={shared.primary} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
      {saved && <p style={shared.success} role="status">Saved.</p>}
    </form>
  )
}
