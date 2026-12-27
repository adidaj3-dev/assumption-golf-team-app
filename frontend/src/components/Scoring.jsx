import Icon from '../shell/Icon.jsx'
import './scoring.css'

// The hole-by-hole screen, shared by practice, team event and qualifier rounds.
// It sits straight on the photo, with no white card, so the hole and the
// player are the first things you read.
export function ScoringScreen({ player, course, hole, holeCount, onBack, onExit, exitExtra, note, error, nextLabel, onNext, nextDisabled, children }) {
  const facts = [
    ['Par', hole.par],
    ['Yards', hole.yardage],
    ['Handicap', hole.handicap],
  ].filter(([, value]) => value != null && value !== 0)

  return (
    <div className="scoring">
      <div className="scoring-top">
        <button onClick={onExit}>Save &amp; exit</button>
        {exitExtra}
      </div>

      <header className="scoring-hole">
        <div>
          <p className="scoring-player">{player}</p>
          <p className="scoring-course">{course}</p>
        </div>
        <h1>Hole {hole.hole_number}<small> of {holeCount}</small></h1>
        <dl>
          {facts.map(([label, value]) => (
            <div key={label}><dd>{value}</dd><dt>{label}</dt></div>
          ))}
        </dl>
        {note && <p className="scoring-note">{note}</p>}
      </header>

      {children}

      {error && <p className="scoring-error" role="alert">{error}</p>}

      <div className="scoring-next">
        {onBack && (
          <button className="scoring-prev" onClick={onBack} aria-label="Previous hole"><Icon name="back" /></button>
        )}
        <button onClick={onNext} disabled={nextDisabled}>{nextLabel}</button>
      </div>
    </div>
  )
}

export function Question({ label, hint, inline, children }) {
  return (
    <section className={`scoring-question${inline ? ' scoring-inline' : ''}`} aria-label={label}>
      <h2>{label}{hint && <small>{hint}</small>}</h2>
      {children}
    </section>
  )
}

function scoreName(strokes, par) {
  if (strokes === 1) return 'Ace'
  const names = { '-3': 'Albatross', '-2': 'Eagle', '-1': 'Birdie', 0: 'Par', 1: 'Bogey', 2: 'Double', 3: 'Triple' }
  return names[strokes - par] || `+${strokes - par}`
}

export function StrokePicker({ options, par, value, onChange }) {
  return (
    <div className="scoring-tiles scoring-strokes" style={{ '--columns': options.length > 8 ? 5 : options.length === 6 ? 3 : 4 }}>
      {options.map((n) => (
        <button key={n} aria-pressed={value === n} onClick={() => onChange(n)}>
          {n}<small>{scoreName(n, par)}</small>
        </button>
      ))}
    </div>
  )
}

export function TilePicker({ options, value, onChange }) {
  return (
    <div className="scoring-tiles" style={{ '--columns': options.length }}>
      {options.map((o) => (
        <button key={o.label} aria-pressed={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  )
}

export const YES_NO = [{ value: true, label: 'Yes' }, { value: false, label: 'No' }]
