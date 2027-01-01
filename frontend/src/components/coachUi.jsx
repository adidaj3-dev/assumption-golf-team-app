import { Field, ui } from './scheduleUi.jsx'

// Pieces shared by the assistant coach and the prospect list.

export const toPar = (n) => (n == null ? '—' : Number(n.toFixed(1)) === 0 ? 'E' : `${n > 0 ? '+' : ''}${Number(n.toFixed(1))}`)

export const money = (n) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })

export const showDay = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

export const classShort = (year) => ({ freshman: 'Fr.', sophomore: 'So.', junior: 'Jr.', senior: 'Sr.' })[year.toLowerCase()] || year

// '' from an empty box means "not given", which the server calls null.
export const numberOrNull = (v) => (v === '' || v == null ? null : Number(v))
export const textOrNull = (v) => (v || '').trim() || null

export const today = () => new Date().toLocaleDateString('en-CA')

// The school year we're in: 2026 is 2026-27. A new one starts in July.
export const schoolYear = () => new Date().getFullYear() - (new Date().getMonth() < 6 ? 1 : 0)
export const yearName = (year) => `${year}-${String((year + 1) % 100).padStart(2, '0')}`

export function YearField({ label, value, onChange, from = 0, count = 6 }) {
  const first = schoolYear() + from
  return (
    <Field label={label}>
      <select style={ui.input} value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {Array.from({ length: count }, (_, i) => first + i).map((y) => <option key={y} value={y}>{yearName(y)}</option>)}
      </select>
    </Field>
  )
}

// What a year would cost a family, as the server worked it out.
export function QuoteLines({ quote: q }) {
  const rows = [
    ['Cost of attendance', money(q.cost)],
    ['Athletic aid', `− ${money(q.athletic_aid)}`],
    ['Merit and need aid', q.need_aid == null ? 'Not known yet' : `− ${money(q.need_aid)}`],
  ]
  return (
    <div style={ui.card}>
      {rows.map(([label, value]) => (
        <div key={label} style={{ ...ui.cardTop, padding: '0.2rem 0' }}><span>{label}</span><span>{value}</span></div>
      ))}
      <div style={{ ...ui.cardTop, marginTop: '0.4rem', paddingTop: '0.6rem', borderTop: '1px solid #c9d1d9' }}>
        <span style={ui.cardName}>Family pays, {q.year_name}</span><span style={ui.finish}>{q.family_pays == null ? 'Not known yet' : money(q.family_pays)}</span>
      </div>
      {q.family_pays == null && <div style={ui.cardMeta}>The school works this out after the family files. Enter its merit and need-based aid when you hear.</div>}
      {q.over_cost && <div style={{ ...ui.cardMeta, fontWeight: 650 }}>This is more aid than the full cost.</div>}
      {q.budget_left != null && (
        <div style={{ ...ui.cardMeta, fontWeight: q.budget_left < 0 ? 650 : 400 }}>
          {q.budget_left < 0 ? `Over your athletic aid budget by ${money(-q.budget_left)}` : `Leaves ${money(q.budget_left)} of that year's athletic aid`}
        </div>
      )}
      {q.scholarships_used > q.scholarship_limit && (
        <div style={{ ...ui.cardMeta, fontWeight: 650 }}>About {q.scholarships_used} full scholarships, over the limit of {q.scholarship_limit}</div>
      )}
    </div>
  )
}
