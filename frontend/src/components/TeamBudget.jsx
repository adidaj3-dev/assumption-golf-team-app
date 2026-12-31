import { useEffect, useState } from 'react'
import { api } from '../api.js'
import { shared } from '../ui.js'
import { money, numberOrNull, schoolYear, YearField } from './coachUi.jsx'
import { useForm, useSaving } from './fundraiserUi.jsx'
import { Field, FormActions, ui } from './scheduleUi.jsx'

const CATEGORIES = { travel: 'Travel', lodging: 'Lodging', meals: 'Meals', entry: 'Entry fees', equipment: 'Equipment', recruiting: 'Recruiting', other: 'Other' }
const WHOSE = { both: 'Both teams', men: 'Men', women: 'Women' }

// What the year was planned to cost, what it has cost, and where it is heading.
export default function TeamBudget({ run }) {
  const [year, setYear] = useState(schoolYear())
  const [page, setPage] = useState(null)
  const [editing, setEditing] = useState(null) // a line, or {} for a new one

  useEffect(() => { setPage(null); run(() => api(`/assistant/budget?year=${year}`)).then(setPage) }, [year, run])

  if (editing) {
    return <BudgetLine line={editing} year={year} tournaments={page.tournaments} run={run} onDone={(answer) => { if (answer) setPage(answer); setEditing(null) }} />
  }
  return (
    <>
      <YearField label="School year" from={-1} count={4} value={year} onChange={setYear} />
      {!page ? <p style={ui.muted}>Loading…</p> : (
        <>
          <Totals title="So far" rows={[{ ...page.total, name: 'Whole year' }]} />
          <button style={shared.primary} onClick={() => setEditing({})}>Add a cost</button>
          {page.items.length === 0 && <p style={ui.muted}>Nothing here yet. Start with what you plan to spend, and fill in the real cost when you have it.</p>}
          {page.by_category.length > 0 && <Totals title="By kind" rows={page.by_category.map((r) => ({ ...r, name: CATEGORIES[r.name] }))} />}
          {page.by_tournament.length > 0 && <Totals title="By tournament" rows={page.by_tournament} />}
          {page.items.length > 0 && <h3 style={ui.sectionTitle}>Every cost</h3>}
          {page.items.map((i) => (
            <button key={i.id} style={shared.link} onClick={() => setEditing(i)}>
              <span style={ui.cardTop}><span style={ui.cardName}>{i.label}</span><span style={ui.finish}>{money(i.actual ?? i.planned)}</span></span>
              <span style={{ ...ui.cardMeta, display: 'block' }}>
                {CATEGORIES[i.category]} · {WHOSE[i.team]} · {i.actual == null ? 'planned' : `spent, ${money(i.planned)} planned`}
              </span>
            </button>
          ))}
        </>
      )}
    </>
  )
}

function Totals({ title, rows }) {
  return (
    <>
      <h3 style={ui.sectionTitle}>{title}</h3>
      {rows.map((r) => (
        <div key={r.name} style={ui.card}>
          <div style={ui.cardTop}><span style={ui.cardName}>{r.name}</span><span style={ui.finish}>{money(r.expected)} expected</span></div>
          <div style={ui.cardMeta}>{money(r.actual)} spent · {money(r.planned)} planned</div>
        </div>
      ))}
    </>
  )
}

function BudgetLine({ line, year, tournaments, run, onDone }) {
  const { form, bind } = useForm({
    team: 'both', category: 'travel', label: '', planned: '', schedule_tournament_id: '', ...line, actual: line.actual ?? '',
  })
  const [saving, once] = useSaving()

  async function submit(e) {
    e.preventDefault()
    const body = {
      team: form.team, category: form.category, label: form.label, year, planned: Number(form.planned || 0),
      actual: numberOrNull(form.actual), schedule_tournament_id: form.schedule_tournament_id || null,
    }
    const answer = await once(() => run(() => api(line.id ? `/assistant/budget/${line.id}` : '/assistant/budget', { method: line.id ? 'PUT' : 'POST', body })))
    if (answer) onDone(answer)
  }
  async function remove() {
    if (!window.confirm(`Delete ${line.label}?`)) return
    const answer = await once(() => run(() => api(`/assistant/budget/${line.id}?year=${year}`, { method: 'DELETE' })))
    if (answer) onDone(answer)
  }

  const number = { type: 'number', inputMode: 'decimal', min: 0, step: '0.01' }
  return (
    <form onSubmit={submit}>
      <h3 style={ui.sectionTitle}>{line.id ? 'Change this cost' : 'Add a cost'}</h3>
      <Field label="What it is"><input required maxLength={120} {...bind('label')} placeholder="Van to Norristown" /></Field>
      <div style={ui.pair}>
        <Field label="Kind"><select {...bind('category')}>{Object.entries(CATEGORIES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Team"><select {...bind('team')}>{Object.entries(WHOSE).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Planned"><input {...number} {...bind('planned')} /></Field>
        <Field label="Real cost"><input {...number} {...bind('actual')} placeholder="When you know it" /></Field>
      </div>
      <Field label="Tournament">
        <select {...bind('schedule_tournament_id')}>
          <option value="">None</option>
          {tournaments.map((t) => <option key={t.id} value={t.id}>{t.name} ({WHOSE[t.team]})</option>)}
        </select>
      </Field>
      <FormActions saving={saving} saveLabel="Save" onCancel={() => onDone(null)} />
      {line.id && <button type="button" style={ui.dangerBtn} disabled={saving} onClick={remove}>Delete this cost</button>}
    </form>
  )
}
