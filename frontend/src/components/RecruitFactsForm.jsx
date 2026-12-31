import { useForm, useSaving } from './fundraiserUi.jsx'
import { STAGES } from './recruitingUi.jsx'
import { Field, FormActions, ui } from './scheduleUi.jsx'

const TEXT = [['full_name', 'Name'], ['email', 'Email'], ['phone', 'Phone'], ['high_school', 'High school'], ['hometown', 'Hometown'],
  ['intended_major', 'Major'], ['test_scores', 'Test scores'], ['current_college', 'College now, if a transfer'], ['coach_notes', 'My notes']]
const NUMBERS = [['grad_year', 'Class of', 1], ['scoring_average', 'Scoring average', 0.01], ['handicap', 'Handicap (plus is negative)', 0.1],
  ['gpa', 'GPA', 0.01], ['gpa_scale', 'GPA is out of', 0.1]]

// A recruit's facts, typed by the coach. Used to change them, to add someone
// by hand, and to enter an email's facts when no AI is connected.
export default function FactsForm({ recruit, title, note, onSave, onCancel }) {
  const { form, bind } = useForm({ stage: 'new', ...recruit })
  const [saving, run] = useSaving()
  function submit(e) {
    e.preventDefault()
    const body = { team: form.team || null, stage: form.stage }
    for (const [field] of TEXT) body[field] = form[field] || (field === 'full_name' ? '' : null)
    for (const [field] of NUMBERS) body[field] = form[field] === '' || form[field] == null ? null : Number(form[field])
    run(() => onSave(body))
  }
  return (
    <form onSubmit={submit}>
      <h3 style={ui.sectionTitle}>{title}</h3>
      {note && <p style={ui.muted}>{note}</p>}
      <div style={ui.pair}>
        <Field label="Stage"><select {...bind('stage')}>{STAGES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></Field>
        <Field label="Team"><select {...bind('team')}><option value="">Not known</option><option value="men">Men</option><option value="women">Women</option></select></Field>
        {NUMBERS.map(([field, label, step]) => <Field key={field} label={label}><input type="number" step={step} {...bind(field)} /></Field>)}
      </div>
      {TEXT.map(([field, label]) => (
        <Field key={field} label={label}>
          {field === 'coach_notes'
            ? <textarea rows={3} maxLength={4000} {...bind(field)} />
            : <input maxLength={300} required={field === 'full_name'} {...bind(field)} />}
        </Field>
      ))}
      <FormActions saving={saving} saveLabel="Save" onCancel={onCancel} />
    </form>
  )
}
