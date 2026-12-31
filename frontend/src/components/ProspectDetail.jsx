import { useEffect, useState } from 'react'
import { api } from '../api.js'
import { shared } from '../ui.js'
import { QuoteLines, showDay, textOrNull, today, toPar, yearName } from './coachUi.jsx'
import { useForm, useSaving } from './fundraiserUi.jsx'
import ProspectForm from './ProspectForm.jsx'
import { Choice, Field, FormActions, ui } from './scheduleUi.jsx'

const ANSWERS = [{ value: 'yes', label: 'Yes' }, { value: 'maybe', label: 'Maybe' }, { value: 'no', label: 'No' }]
const REASONS = ['Scoring', 'Improving', 'Tough events', 'Grades', 'Cost', 'Swing', 'Attitude', 'Timing', 'Not interested']

// Everything about one prospect, and the coach's yes, maybe or no.
export default function ProspectDetail({ id, run, onBack }) {
  const [p, setP] = useState(null)
  const [form, setForm] = useState(null) // 'edit' or 'result'
  const [saving, once] = useSaving()
  useEffect(() => { run(() => api(`/prospects/${id}`)).then(setP) }, [id, run])

  const back = <button style={shared.back} onClick={onBack}>← Prospects</button>
  if (!p) return <>{back}<p style={ui.muted}>Loading…</p></>
  if (form === 'edit') return <ProspectForm initial={p} run={run} onCancel={() => setForm(null)} onSaved={(answer) => { setP(answer); setForm(null) }} />
  if (form === 'result') return <AddResult id={id} run={run} onDone={(answer) => { if (answer) setP(answer); setForm(null) }} />

  const act = async (path, options) => {
    const answer = await once(() => run(() => api(`/prospects/${id}${path}`, options)))
    if (answer) setP(answer)
  }
  async function remove() {
    if (!window.confirm(`Delete ${p.full_name} and everything saved about them?`)) return
    if (await once(() => run(() => api(`/prospects/${id}`, { method: 'DELETE' })))) onBack()
  }
  const about = [p.grad_year && `Class of ${p.grad_year}`, p.school, p.hometown, p.gpa != null && `${p.gpa} GPA`].filter(Boolean)

  return (
    <>
      {back}
      <h3 style={{ margin: 0 }}>{p.full_name}</h3>
      <p style={ui.muted}>{about.join(' · ')}</p>
      {p.contact && <p style={{ ...ui.muted, fontWeight: 650 }}>{p.contact}</p>}
      {p.improved != null && <p style={shared.success}>{p.improved} strokes better than when you said no.</p>}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', margin: '1rem 0' }}>
        <Stat value={p.strokes_saved ?? '—'} label={`strokes a round saved, ${yearName(p.start)}`} />
        <Stat value={toPar(p.average)} label={p.average_source || 'no scores yet'} />
      </div>
      {p.average != null && p.strokes_saved == null && <p style={ui.muted}>Strokes saved needs this year's team scores first.</p>}
      {p.strokes_saved === 0 && <p style={ui.muted}>On these scores they wouldn't make your five that year.</p>}
      {p.strokes_per_1000 != null && <p style={ui.muted}>{p.strokes_per_1000} strokes a round for each $1,000 of athletic aid.</p>}
      {p.link && <p><a href={p.link} target="_blank" rel="noreferrer">Open their link</a></p>}
      {p.notes && <p style={{ whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{p.notes}</p>}

      <Decision key={p.decisions.length} p={p} saving={saving} onSave={(body) => act('/decision', { method: 'POST', body })} />

      <h3 style={ui.sectionTitle}>What a year would cost</h3>
      <QuoteLines quote={p.aid} />
      <p style={ui.muted}>For planning only. The financial aid office gives the official figure.</p>

      <h3 style={ui.sectionTitle}>Results</h3>
      {p.results.map((r) => (
        <div key={r.id} style={ui.card}>
          <div style={ui.cardTop}><span style={ui.cardName}>{r.event}</span><span style={ui.finish}>{r.scores.join('-')}</span></div>
          <div style={ui.cardMeta}>{[showDay(r.played_on), `par ${r.course_par}`, r.finish, r.source !== 'typed' && r.source].filter(Boolean).join(' · ')}</div>
          <button style={ui.linkBtn} disabled={saving} onClick={() => window.confirm(`Delete ${r.event}?`) && act(`/results/${r.id}`, { method: 'DELETE' })}>Delete</button>
        </div>
      ))}
      <button style={shared.secondary} onClick={() => setForm('result')}>Add a result</button>

      {p.rankings.length > 0 && <h3 style={ui.sectionTitle}>Rankings</h3>}
      {p.rankings.map((r) => <div key={r.id} style={ui.cardMeta}>{showDay(r.as_of)}: No. {r.rank}, {r.source}</div>)}

      <div style={ui.actions}>
        <button style={ui.secondaryBtn} onClick={() => setForm('edit')}>Change details</button>
      </div>
      <button style={ui.dangerBtn} disabled={saving} onClick={remove}>Delete this player</button>
    </>
  )
}

function Stat({ value, label }) {
  return <div style={shared.stat}><div style={shared.statValue}>{value}</div><div style={shared.statLabel}>{label}</div></div>
}

function Decision({ p, saving, onSave }) {
  const last = p.decisions[0]
  const [status, setStatus] = useState(p.status === 'new' ? null : p.status)
  const [reasons, setReasons] = useState(last?.reasons || [])
  const [note, setNote] = useState(last?.note || '')
  const flip = (r) => setReasons((all) => (all.includes(r) ? all.filter((x) => x !== r) : [...all, r]))
  return (
    <section>
      <h3 style={ui.sectionTitle}>Do you want them?</h3>
      {last && <p style={ui.muted} role="status">You said {last.status} on {new Date(last.created_at).toLocaleDateString()}.</p>}
      <Choice label="Your answer" options={ANSWERS} value={status} onChange={setStatus} />
      {status && (
        <>
          <div style={ui.fieldLabel}>Why? It learns from this.</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            {REASONS.map((r) => (
              <button key={r} type="button" aria-pressed={reasons.includes(r)} style={reasons.includes(r) ? shared.smallPrimary : shared.small} onClick={() => flip(r)}>{r}</button>
            ))}
          </div>
          <Field label="Note"><input style={ui.input} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <button style={shared.primary} disabled={saving} onClick={() => onSave({ status, reasons, note: textOrNull(note) })}>{saving ? 'Saving…' : 'Save my answer'}</button>
        </>
      )}
    </section>
  )
}

function AddResult({ id, run, onDone }) {
  const { form, bind } = useForm({ event: '', played_on: today(), scores: '', course_par: 72, finish: '' })
  const [saving, once] = useSaving()
  async function submit(e) {
    e.preventDefault()
    const body = { ...form, scores: (form.scores.match(/\d+/g) || []).map(Number), course_par: Number(form.course_par), finish: textOrNull(form.finish) }
    const answer = await once(() => run(() => api(`/prospects/${id}/results`, { method: 'POST', body })))
    if (answer) onDone(answer)
  }
  return (
    <form onSubmit={submit}>
      <h3 style={ui.sectionTitle}>Add a result</h3>
      <Field label="Tournament"><input required minLength={2} maxLength={160} {...bind('event')} /></Field>
      <div style={ui.pair}>
        <Field label="Last day"><input type="date" required max={today()} {...bind('played_on')} /></Field>
        <Field label="Course par"><input type="number" required min={54} max={80} {...bind('course_par')} /></Field>
        <Field label="Round scores"><input required {...bind('scores')} placeholder="74-76" /></Field>
        <Field label="Finish"><input maxLength={40} {...bind('finish')} placeholder="T5 of 60" /></Field>
      </div>
      <FormActions saving={saving} saveLabel="Save" onCancel={() => onDone(null)} />
    </form>
  )
}
