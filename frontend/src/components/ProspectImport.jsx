import { useState } from 'react'
import { api } from '../api.js'
import { shared } from '../ui.js'
import { today, toPar } from './coachUi.jsx'
import { Check, useForm, useSaving } from './fundraiserUi.jsx'
import { Field, FormActions, TEAMS, ui } from './scheduleUi.jsx'

// Brings in a rankings list or tournament results from a spreadsheet. The coach
// sees what would happen before anything is saved.
export default function ProspectImport({ team, run, onBack }) {
  const { form, set, bind } = useForm({ team, kind: 'junior', source: '', as_of: today(), text: '', only_wanted: false })
  const [preview, setPreview] = useState(null)
  const [saving, once] = useSaving()

  const send = (save) => once(() => run(() => api('/prospects/import', { method: 'POST', body: { ...form, save } })))
  async function check(e) {
    e.preventDefault()
    const answer = await send(false)
    if (answer) { setPreview(answer); window.scrollTo(0, 0) }
  }
  async function save() {
    const answer = await send(true)
    if (answer) { setPreview(answer); window.scrollTo(0, 0) }
  }
  async function readFile(e) {
    const file = e.target.files[0]
    if (file) set({ text: await file.text(), source: form.source || file.name.replace(/\.\w+$/, '') })
  }

  if (preview) {
    return (
      <>
        <h3 style={ui.sectionTitle}>{preview.saved ? 'Saved' : 'Does this look right?'}</h3>
        <div style={ui.card}>
          <div style={ui.cardName}>{preview.new} new, {preview.already_listed} already on your list</div>
          <div style={ui.cardMeta}>{preview.rankings} rankings · {preview.results} results</div>
        </div>
        {!preview.saved && preview.examples.map((r, i) => (
          <div key={i} style={ui.cardMeta}>
            {[r.name, r.grad_year && `Class of ${r.grad_year}`, r.rank && `No. ${r.rank}`, r.average && `${r.average} average (${toPar(r.average - 72)})`, r.hometown].filter(Boolean).join(' · ')}
          </div>
        ))}
        {preview.skipped_count > 0 && (
          <details style={{ marginTop: '1rem' }}>
            <summary style={{ minHeight: 44, fontWeight: 650 }}>{preview.skipped_count} {preview.skipped_count === 1 ? 'note' : 'notes'} about rows left out</summary>
            {preview.skipped.map((s) => <div key={s} style={ui.cardMeta}>{s}</div>)}
          </details>
        )}
        <div style={ui.actions}>
          {preview.saved
            ? <button style={ui.primaryBtn} onClick={onBack}>See the list</button>
            : <><button style={ui.primaryBtn} disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save them'}</button><button style={ui.secondaryBtn} onClick={() => setPreview(null)}>Go back</button></>}
        </div>
      </>
    )
  }
  return (
    <form onSubmit={check}>
      <h3 style={ui.sectionTitle}>Bring in a list</h3>
      <p style={ui.muted}>
        Copy the rows from a spreadsheet, with the line of column names, or pick a CSV file. Name is the only column it needs. It
        also understands rank, class, city, state, school, GPA and average, or for results: tournament, date, par, R1, R2, R3 and finish.
      </p>
      <div style={ui.pair}>
        <Field label="Team"><select {...bind('team')}>{TEAMS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></Field>
        <Field label="Who they are"><select {...bind('kind')}><option value="junior">High school</option><option value="transfer">Transfer portal</option><option value="watch">At a college</option></select></Field>
        <Field label="Where it's from"><input required minLength={2} maxLength={80} {...bind('source')} placeholder="JGS class of 2029" /></Field>
        <Field label="List date"><input type="date" required max={today()} {...bind('as_of')} /></Field>
      </div>
      <Field label="CSV file"><input type="file" accept=".csv,.tsv,.txt,text/csv" onChange={readFile} style={{ ...ui.input, paddingTop: '0.75rem' }} /></Field>
      <Field label="Or paste it"><textarea rows={8} required minLength={5} {...bind('text')} style={{ ...ui.input, fontFamily: 'monospace', fontSize: '0.85rem' }} placeholder={'Rank\tPlayer\tClass\tCity\tState'} /></Field>
      <Check label="Only classes I'm recruiting" checked={form.only_wanted} onChange={(only_wanted) => set({ only_wanted })} />
      <p style={ui.muted}>Use the same "where it's from" each week, so climbs show up.</p>
      <FormActions saving={saving} saveLabel="Check it first" onCancel={onBack} />
    </form>
  )
}
