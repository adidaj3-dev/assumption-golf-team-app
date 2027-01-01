import { api } from '../api.js'
import { numberOrNull, schoolYear, textOrNull, YearField } from './coachUi.jsx'
import { useForm, useSaving } from './fundraiserUi.jsx'
import { Field, FormActions, TEAMS, ui } from './scheduleUi.jsx'

const KINDS = { junior: 'High school', transfer: 'In the transfer portal', watch: 'At a college, not in the portal' }
const NUMBERS = ['grad_year', 'gpa', 'scoring_average', 'need_aid', 'athletic_aid']
const WORDS = ['hometown', 'school', 'link', 'notes']

// Adds a prospect, or changes one (`initial` with an id).
export default function ProspectForm({ initial, run, onSaved, onCancel }) {
  const { form, set, bind } = useForm({ kind: 'junior', start_year: schoolYear() + 1, ...initial, ...(initial.id && !initial.start_year ? { start_year: initial.start } : {}) })
  const [saving, once] = useSaving()

  async function submit(e) {
    e.preventDefault()
    const body = {
      team: form.team, kind: form.kind, full_name: form.full_name.trim(), start_year: form.kind === 'junior' ? null : form.start_year,
      ...Object.fromEntries(NUMBERS.map((k) => [k, numberOrNull(form[k])])), ...Object.fromEntries(WORDS.map((k) => [k, textOrNull(form[k])])),
    }
    const answer = await once(() => run(() => api(initial.id ? `/prospects/${initial.id}` : '/prospects', { method: initial.id ? 'PUT' : 'POST', body })))
    if (answer) onSaved(answer)
  }

  const number = { type: 'number', inputMode: 'decimal', step: 'any', min: 0 }
  return (
    <form onSubmit={submit}>
      <h3 style={ui.sectionTitle}>{initial.id ? 'Change details' : 'Add a player'}</h3>
      <Field label="Name"><input required minLength={2} maxLength={120} {...bind('full_name')} /></Field>
      <div style={ui.pair}>
        <Field label="Team"><select {...bind('team')}>{TEAMS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></Field>
        <Field label="Now"><select {...bind('kind')}>{Object.entries(KINDS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        {form.kind === 'junior'
          ? <Field label="High school class"><input {...number} step={1} min={2010} max={2050} {...bind('grad_year')} placeholder={String(schoolYear() + 2)} /></Field>
          : <YearField label="Would start" from={1} count={4} value={form.start_year} onChange={(start_year) => set({ start_year })} />}
        <Field label="Scoring average"><input {...number} min={55} max={130} {...bind('scoring_average')} placeholder="74.5" /></Field>
        <Field label="GPA"><input {...number} max={5} {...bind('gpa')} /></Field>
        <Field label="Hometown"><input maxLength={120} {...bind('hometown')} placeholder="City, state" /></Field>
        <Field label="Athletic aid in mind"><input {...number} {...bind('athletic_aid')} /></Field>
      </div>
      <Field label="Merit and need-based aid, from the school"><input {...number} {...bind('need_aid')} placeholder="Leave empty until they tell you" /></Field>
      <Field label="School"><input maxLength={120} {...bind('school')} /></Field>
      <Field label="Link"><input type="url" pattern="https?://.*" maxLength={500} {...bind('link')} placeholder="https://" /></Field>
      <Field label="Your notes"><textarea rows={4} maxLength={5000} {...bind('notes')} /></Field>
      <p style={ui.muted}>The scoring average is only used until there are 3 rounds of results from the last year.</p>
      <FormActions saving={saving} saveLabel="Save" onCancel={onCancel} />
    </form>
  )
}
