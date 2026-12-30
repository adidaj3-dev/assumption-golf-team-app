import { shared } from '../ui.js'

// The form for a round entered as totals instead of hole by hole. The coach
// fills it in under Quick Score Entry, and again when fixing that round.
export const BLANK_TOTALS = {
  courseName: '', coursePar: '', strokes: '', putts: '',
  fairwaysHit: '', fairwaysTotal: '', girHit: '', girTotal: '',
}

export const totalsReady = (f) => !!(f.courseName.trim() && f.coursePar && f.strokes)

// What the server has, as form values.
export function totalsForm(t) {
  const text = (v) => (v == null ? '' : `${v}`)
  return {
    courseName: text(t.course_name), coursePar: text(t.course_par), strokes: text(t.strokes), putts: text(t.putts),
    fairwaysHit: text(t.fairways_hit), fairwaysTotal: text(t.fairways_total),
    girHit: text(t.gir_hit), girTotal: text(t.gir_total),
  }
}

// The form values as the server wants them. A blank is "not recorded", never 0.
export function totalsPayload(f, scoreOnly) {
  const stat = (v) => (scoreOnly || v === '' ? null : Number(v))
  return {
    course_name: f.courseName.trim(),
    course_par: Number(f.coursePar),
    strokes: Number(f.strokes),
    putts: stat(f.putts),
    fairways_hit: stat(f.fairwaysHit),
    fairways_total: stat(f.fairwaysTotal),
    gir_hit: stat(f.girHit),
    gir_total: stat(f.girTotal),
  }
}

export default function RoundTotalsFields({ value, onChange, scoreOnly }) {
  const field = (key) => ({ value: value[key], onChange: (e) => onChange({ ...value, [key]: e.target.value }) })
  const number = (key) => ({ ...field(key), type: 'number', inputMode: 'numeric', min: 0 })
  const pair = (label, made, total) => (
    <>
      <div style={shared.label}>{label} (made / total)</div>
      <div style={styles.pairRow}>
        <input style={styles.pairInput} aria-label={`${label}, made`} placeholder="made" {...number(made)} />
        <span>/</span>
        <input style={styles.pairInput} aria-label={`${label}, total`} placeholder="total" {...number(total)} />
      </div>
    </>
  )
  return (
    <>
      <label style={shared.label}>
        Course name
        <input style={shared.input} placeholder="e.g. Pleasant Valley" {...field('courseName')} />
      </label>
      <label style={shared.label}>
        Course par
        <input style={shared.input} placeholder="e.g. 72" {...number('coursePar')} />
      </label>
      <label style={shared.label}>
        Total score shot
        <input style={shared.input} {...number('strokes')} />
      </label>
      {!scoreOnly && (
        <>
          <label style={shared.label}>
            Total putts
            <input style={shared.input} {...number('putts')} />
          </label>
          {pair('Fairways hit', 'fairwaysHit', 'fairwaysTotal')}
          {pair('Greens hit', 'girHit', 'girTotal')}
        </>
      )}
    </>
  )
}

const styles = {
  pairRow: { display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.25rem' },
  pairInput: { ...shared.input, flex: 1, minWidth: 0, marginTop: 0 },
}
