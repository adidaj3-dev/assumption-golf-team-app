import { useEffect, useState } from 'react'
import { api } from '../api.js'
import { shared } from '../ui.js'
import { money, numberOrNull, QuoteLines, schoolYear, YearField, yearName } from './coachUi.jsx'
import { useForm, useSaving } from './fundraiserUi.jsx'
import { Field, FormActions, ui } from './scheduleUi.jsx'

const BLANK = { gpa: '', merit: '', need_aid: '', athletic_aid: '' }

// What a year costs a family, and what athletic aid is already spoken for.
export default function AidPlanner({ team, run }) {
  const [page, setPage] = useState(null)
  const [quote, setQuote] = useState(null)
  const [adding, setAdding] = useState(false)
  const [saving, once] = useSaving()
  const { form, set, bind } = useForm({ ...BLANK, year: schoolYear() + 1 })

  useEffect(() => { run(() => api('/assistant/aid')).then(setPage) }, [run])

  async function work(e) {
    e.preventDefault()
    const body = {
      team, year: form.year, gpa: numberOrNull(form.gpa), merit: numberOrNull(form.merit),
      need_aid: Number(form.need_aid || 0), athletic_aid: Number(form.athletic_aid || 0),
    }
    const answer = await once(() => run(() => api('/assistant/aid/quote', { method: 'POST', body })))
    if (answer) setQuote(answer)
  }

  async function remove(award) {
    if (!window.confirm(`Remove ${award.name}'s athletic aid?`)) return
    const answer = await once(() => run(() => api(`/assistant/aid/awards/${award.id}`, { method: 'DELETE' })))
    if (answer) setPage(answer)
  }

  const number = { type: 'number', inputMode: 'decimal', min: 0, step: 'any' }
  return (
    <>
      <h3 style={ui.sectionTitle}>What would a family pay?</h3>
      <form onSubmit={work}>
        <div style={ui.pair}>
          <YearField label="School year" value={form.year} onChange={(year) => set({ year })} />
          <Field label="GPA"><input {...number} max={5} {...bind('gpa')} /></Field>
          <Field label="Need-based aid"><input {...number} {...bind('need_aid')} placeholder="If known" /></Field>
          <Field label="Athletic aid"><input {...number} {...bind('athletic_aid')} /></Field>
        </div>
        <Field label="Merit award, if you know it"><input {...number} {...bind('merit')} placeholder="Otherwise worked out from the GPA" /></Field>
        <button style={shared.primary} disabled={saving}>Work it out</button>
      </form>
      {quote && <QuoteLines quote={quote} />}
      <p style={ui.muted}>For planning only. The official figure comes from the financial aid office, so don't quote this one to a family.</p>

      <h3 style={ui.sectionTitle}>Athletic aid by year</h3>
      {!page && <p style={ui.muted}>Loading…</p>}
      {page?.years.filter((y) => y.team === team).map((y) => (
        <div key={y.year} style={ui.card}>
          <div style={ui.cardTop}><span style={ui.cardName}>{y.year_name}</span><span style={ui.finish}>{money(y.used)} used</span></div>
          <div style={ui.cardMeta}>
            {y.budget == null ? 'Add your budget under Setup to see what is left' : y.left < 0 ? `Over budget by ${money(-y.left)}` : `${money(y.left)} left`}
            {' · '}about {y.scholarships} of {y.limit} full scholarships
          </div>
        </div>
      ))}

      <h3 style={ui.sectionTitle}>Who has it</h3>
      {page?.awards.filter((a) => a.team === team).map((a) => (
        <div key={a.id} style={ui.card}>
          <div style={ui.cardTop}><span style={ui.cardName}>{a.name}</span><span style={ui.finish}>{money(a.amount)} a year</span></div>
          <div style={ui.cardMeta}>{a.first_year === a.last_year ? yearName(a.first_year) : `${yearName(a.first_year)} through ${yearName(a.last_year)}`}</div>
          <button style={ui.linkBtn} disabled={saving} onClick={() => remove(a)}>Remove</button>
        </div>
      ))}
      {adding
        ? <AddAward team={team} run={run} onDone={(answer) => { if (answer) setPage(answer); setAdding(false) }} />
        : <button style={shared.secondary} onClick={() => setAdding(true)}>Add a player's athletic aid</button>}
    </>
  )
}

function AddAward({ team, run, onDone }) {
  const { form, set, bind } = useForm({ name: '', amount: '', first_year: schoolYear(), last_year: schoolYear() })
  const [saving, once] = useSaving()
  async function submit(e) {
    e.preventDefault()
    const answer = await once(() => run(() => api('/assistant/aid/awards', { method: 'POST', body: { ...form, team, amount: Number(form.amount) } })))
    if (answer) onDone(answer)
  }
  return (
    <form onSubmit={submit}>
      <div style={ui.pair}>
        <Field label="Player"><input required maxLength={120} {...bind('name')} /></Field>
        <Field label="Amount a year"><input type="number" inputMode="decimal" required min={0} step="any" {...bind('amount')} /></Field>
        <YearField label="First year" from={-3} count={9} value={form.first_year} onChange={(first_year) => set({ first_year, last_year: Math.max(first_year, form.last_year) })} />
        <YearField label="Last year" from={-3} count={12} value={form.last_year} onChange={(last_year) => set({ last_year })} />
      </div>
      <FormActions saving={saving} saveLabel="Save" onCancel={() => onDone(null)} />
    </form>
  )
}
