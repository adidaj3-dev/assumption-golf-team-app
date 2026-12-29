import { useState } from 'react'
import { CLUBS, formatToPar, greenHit, PUTT_LENGTHS, range, scoreName } from '../golf.js'
import { formatStrokes } from '../handicap.js'
import theme from '@theme'

export const BLANK = { strokes: null, putts: null, fairway: null }
const FEWEST = 9 // score buttons shown before "More"

// Under par brings out the theme's mascot, in room that is always free, so no button moves.
export function HoleHeader({ course, hole, strokes, facts = [] }) {
  return (
    <header>
      <p>{course}</p>
      <h1>Hole {hole.number}</h1>
      {strokes != null && strokes < hole.par && <p className="under-par" role="status"><theme.Mascot size={62} />{theme.underPar(strokes - hole.par)}</p>}
      <dl>
        {[['Par', hole.par], ['Yards', hole.yards], ...facts].filter(([, v]) => v != null).map(([label, v]) => <div key={label}><dd>{v}</dd><dt>{label}</dt></div>)}
      </dl>
    </header>
  )
}

// Everything one player logs on a hole.
export function HoleForm({ form, onChange, hole, trackers, given = 0 }) {
  const [more, setMore] = useState(false)
  const showAll = more || form.strokes > FEWEST
  // At least one stroke gets the ball to the green, so putts stay under strokes.
  const tooMany = (putts) => form.strokes != null && putts >= form.strokes
  const set = (change) => onChange({ ...form, ...change })
  const green = greenHit(form.strokes ? form : null, hole.par)

  return (
    <>
      <Question label="Strokes" hint={gets(given)} columns={5}>
        {range(1, showAll ? 15 : FEWEST).map((n) => (
          <button key={n} className="tall" aria-pressed={form.strokes === n} onClick={() => set({ strokes: n, putts: form.putts >= n ? null : form.putts })}>{n}<small>{scoreName(n, hole.par)}</small></button>
        ))}
        {!showAll && <button className="tall more" onClick={() => setMore(true)}>More</button>}
      </Question>

      <Question label="Putts" columns={6}>
        {range(0, 5).map((n) => (
          <button key={n} disabled={tooMany(n)} aria-pressed={form.putts === n} onClick={() => set({ putts: form.putts === n ? null : n })}>{n}</button>
        ))}
      </Question>

      {trackers.firstPutt && form.putts > 0 && (
        <Pick label="First putt, feet" value={form.firstPutt} options={PUTT_LENGTHS.map((l) => [l, l])} onChange={(firstPutt) => set({ firstPutt })} />
      )}

      {hole.par > 3 && (trackers.direction ? (
        <Pick
          label="Fairway" value={form.fairway ? 'hit' : form.miss} options={[['left', 'Left'], ['hit', 'Hit'], ['right', 'Right']]}
          onChange={(v) => set({ fairway: v == null ? null : v === 'hit', miss: v === 'hit' ? null : v })}
        />
      ) : (
        <Pick inline label="Fairway hit" value={form.fairway} options={[[true, 'Yes'], [false, 'No']]} onChange={(fairway) => set({ fairway, miss: null })} />
      ))}

      {trackers.club && hole.par > 3 && (
        <Pick label="Club off the tee" value={form.club} options={CLUBS.map((c) => [c, c])} onChange={(club) => set({ club })} />
      )}
      {trackers.sand && (
        <Pick label="Greenside bunker" hint="Leave blank if you were not in one" value={form.sand} options={[[true, 'Up and down'], [false, 'Not saved']]} onChange={(sand) => set({ sand })} />
      )}
      {trackers.penalties && (
        <Pick label="Penalty strokes" hint="Leave blank if none" value={form.penalties} options={[1, 2, 3, 4].map((n) => [n, n])} onChange={(penalties) => set({ penalties })} />
      )}

      <p className="green-note" aria-live="polite">
        {green == null ? 'Pick strokes and putts to see if you hit the green in regulation.' : green ? 'Green in regulation' : 'Missed the green in regulation'}
      </p>
    </>
  )
}

export const gets = (given) => (given > 0 ? `Gets ${given} stroke${given === 1 ? '' : 's'} here` : given < 0 ? `Gives back ${-given} here` : null)

// Strokes only, for the people someone is keeping score for. The first tap,
// either way, starts at par.
export function Stepper({ name, par, given, note, value, onChange }) {
  const set = (by) => onChange(value == null ? par : Math.min(20, Math.max(1, value + by)))
  return (
    <div className="stepper" role="group" aria-label={`Strokes for ${name}`}>
      <span className="row-text"><strong>{name}</strong><small>{[gets(given), note].filter(Boolean).join(', ') || `Par ${par}`}</small></span>
      <button onClick={() => set(-1)} aria-label={`One less for ${name}`} disabled={value === 1}>−</button>
      <output aria-live="polite">{value ?? '–'}{value != null && <small>{scoreName(value, par)}</small>}</output>
      <button onClick={() => set(1)} aria-label={`One more for ${name}`}>+</button>
    </div>
  )
}

// One choice, or none: tapping the chosen one again clears it.
export function Pick({ label, hint, inline, value, options, onChange }) {
  return (
    <Question label={label} hint={hint} columns={options.length} inline={inline}>
      {options.map(([v, text]) => (
        <button key={String(v)} aria-pressed={value === v} onClick={() => onChange(value === v ? null : v)}>{text}</button>
      ))}
    </Question>
  )
}

export function Question({ label, hint, columns, inline, children }) {
  return (
    <section className={inline ? 'question inline' : 'question'} role="group" aria-label={label}>
      <h2>{label}{hint && <small>{hint}</small>}</h2>
      <div className="tiles" style={{ '--columns': columns }}>{children}</div>
    </section>
  )
}

// Gross and net for everyone in a group.
export function GroupTable({ rows }) {
  return (
    <table className="list">
      <thead><tr><th scope="col">Player</th><th scope="col">Hdcp</th><th scope="col">Gross</th><th scope="col">Net</th></tr></thead>
      <tbody>
        {rows.map(({ key, name, handicap, total }) => (
          <tr key={key}>
            <th scope="row">{name}</th><td>{formatStrokes(handicap)}</td>
            <td>{total.strokes || '–'} <small>{formatToPar(total.toPar)}</small></td>
            <td>{total.net ?? '–'} {total.net != null && <small>{formatToPar(total.netToPar)}</small>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
