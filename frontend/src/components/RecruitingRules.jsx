import { useState } from 'react'
import { api } from '../api.js'
import { shared } from '../ui.js'
import { useForm, useSaving } from './fundraiserUi.jsx'
import { Field, TEAMS, ui } from './scheduleUi.jsx'

const NUMBERS = [
  ['scoring_meets', 'Average: meets', 0.1], ['scoring_close', 'Average: close', 0.1],
  ['handicap_meets', 'Handicap: meets', 0.1], ['handicap_close', 'Handicap: close', 0.1], ['gpa_min', 'Lowest GPA, of 4.0', 0.01],
]

// The standards recruits are compared with, and how the coach wants replies to sound.
export default function RecruitingRules({ settings, run }) {
  const { form, set, bind } = useForm({ guidance: settings.guidance || '', signature: settings.signature || '' })
  const [teams, setTeams] = useState(() => Object.fromEntries(
    TEAMS.map(({ value }) => [value, { ...settings.criteria[value], grad_years: settings.criteria[value].grad_years.join(', ') }])))
  const [saving, once] = useSaving()
  const [saved, setSaved] = useState(false)

  const change = (team, field, value) => {
    setSaved(false)
    setTeams((t) => ({ ...t, [team]: { ...t[team], [field]: value } }))
  }
  const text = (field) => ({ ...bind(field), onChange: (e) => { setSaved(false); set({ [field]: e.target.value }) } })

  async function submit(e) {
    e.preventDefault()
    const criteria = Object.fromEntries(Object.entries(teams).map(([team, rules]) => [team, {
      ...Object.fromEntries(NUMBERS.map(([field]) => [field, Number(rules[field])])),
      grad_years: (rules.grad_years.match(/\d+/g) || []).map(Number),
    }]))
    if (await once(() => run(() => api('/recruiting/settings', { method: 'PUT', body: { ...form, criteria } })))) setSaved(true)
  }

  return (
    <form onSubmit={submit}>
      {settings.is_placeholder && <p style={ui.error}>These numbers are made up to get you started. Replace them with your real standards.</p>}
      <p style={ui.muted}>
        The scoring average counts first. The handicap is used only when there is no average. Enter a plus handicap as a
        negative number. Saving compares everyone on your list again.
      </p>
      {TEAMS.map(({ value: team, label }) => (
        <fieldset key={team} style={{ margin: 0, padding: 0, border: 'none' }}>
          <legend style={{ padding: '1.25rem 0 0', fontSize: '1.15rem', fontWeight: 700 }}>{label}</legend>
          <div style={ui.pair}>
            {NUMBERS.map(([field, name, step]) => (
              <Field key={field} label={name}>
                <input type="number" required step={step} style={ui.input} value={teams[team][field]} onChange={(e) => change(team, field, e.target.value)} />
              </Field>
            ))}
            <Field label="Classes wanted">
              <input style={ui.input} value={teams[team].grad_years} placeholder="Any year" onChange={(e) => change(team, 'grad_years', e.target.value)} />
            </Field>
          </div>
        </fieldset>
      ))}
      <h3 style={ui.sectionTitle}>Replies</h3>
      <Field label="What you want replies to say">
        <textarea rows={5} maxLength={4000} {...text('guidance')}
          placeholder="Invite strong recruits to call me. Tell everyone to fill in the recruiting questionnaire at…" />
      </Field>
      <Field label="Your signature"><textarea rows={4} maxLength={1000} {...text('signature')} /></Field>
      <button style={shared.primary} disabled={saving}>{saving ? 'Saving…' : 'Save my rules'}</button>
      {saved && <p style={shared.success} role="status">Saved.</p>}
    </form>
  )
}
