import { useEffect, useState } from 'react'
import { api } from '../api.js'
import { SeasonForm } from '../components/ScheduleForms.jsx'
import { Field, ui } from '../components/scheduleUi.jsx'
import { formatDateRange, formatDay, formatToPar, todayIso } from '../scheduleApi.js'
import { shared } from '../ui.js'

// Coach only: opening the bay, the strokes added to sim scores, the settings
// every counting round is played on, and the winter's dates.
export default function WinterSettings() {
  const [s, setS] = useState(null)
  const [error, setError] = useState(null)
  const [editingSeason, setEditingSeason] = useState(false)

  const load = () => api('/sim/settings').then(setS).catch((err) => setError(err.message))
  useEffect(() => { load() }, [])
  async function save(body) {
    setError(null)
    try {
      setS(await api('/sim/settings', { method: 'PATCH', body }))
      return true
    } catch (err) {
      setError(err.message)
      return false
    }
  }

  if (editingSeason) {
    return (
      <SeasonForm
        season={s.season || undefined} kind="winter"
        // The switcher at the top holds the season dates, so start it fresh.
        onSaved={() => window.location.reload()} onCancel={() => setEditingSeason(false)}
      />
    )
  }
  if (!s) return <div style={ui.page}><p style={error ? ui.error : ui.muted}>{error || 'Loading…'}</p></div>

  return (
    <div style={ui.page}>
      <h2 style={ui.heading}>Off season settings</h2>
      {error && <p style={ui.error} role="alert">{error}</p>}
      <BookingWindow s={s} save={save} />
      <Strokes key={`${s.men_strokes}/${s.women_strokes}`} s={s} save={save} />
      <Conditions s={s} save={save} />
      <h3 style={ui.sectionTitle}>Off season dates</h3>
      <p style={ui.muted}>
        {s.season ? `${s.season.name} runs ${formatDateRange(s.season.start_date, s.season.end_date)}.` : 'No off season is set up for this year.'}
      </p>
      <button style={shared.small} onClick={() => setEditingSeason(true)}>{s.season ? 'Change dates' : 'Set the dates'}</button>
    </div>
  )
}

function BookingWindow({ s, save }) {
  const open = s.booking_open_through && s.booking_open_through >= todayIso()
  const seasonEnd = s.season && s.season.end_date > todayIso() ? s.season.end_date : ''
  const [through, setThrough] = useState(open ? s.booking_open_through : seasonEnd)
  return (
    <>
      <h3 style={{ margin: '0 0 0.4rem' }}>Bay booking</h3>
      <p style={ui.muted}>
        {open
          ? `Open through ${formatDay(s.booking_open_through)}. Players, and administrators with the athletic department link, can book any open time.`
          : 'Closed. Put your own schedule in first, then open it so everyone else can book what is left.'}
      </p>
      <Field label="Open for bookings through">
        <input type="date" style={ui.input} value={through} min={todayIso()} onChange={(e) => setThrough(e.target.value)} />
      </Field>
      <div style={{ ...ui.actions, marginTop: '0.75rem' }}>
        <button style={ui.primaryBtn} disabled={!through} onClick={() => save({ booking_open_through: through })}>{open ? 'Save new date' : 'Open booking'}</button>
        {open && <button style={ui.secondaryBtn} onClick={() => save({ booking_open_through: null })}>Close booking</button>}
      </div>
    </>
  )
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

function CheckText({ check, name, locked, onUse }) {
  if (check.suggested == null) {
    return (
      <p style={ui.muted}>
        <strong>{name}:</strong> not enough scores yet. So far {plural(check.sim_rounds, 'sim round')} from {plural(check.players, 'player')} with
        fall scores; it needs {check.needs_rounds} rounds from {check.needs_players} players.
      </p>
    )
  }
  const same = check.suggested === check.strokes
  return (
    <div style={{ marginBottom: '0.6rem' }}>
      <p style={ui.muted}>
        <strong>{name}:</strong> the same {check.players} players averaged {formatToPar(check.fall_avg)} in fall tournaments
        and {formatToPar(check.sim_avg)} in the sim, against {check.compared_to === 'rating' ? 'course rating' : 'par'}. That
        suggests adding {check.suggested}{same ? ', which is what you have.' : `, not ${check.strokes}.`}
      </p>
      {!same && !locked && <button style={shared.small} onClick={onUse}>Use {check.suggested} for the {name.toLowerCase()}</button>}
    </div>
  )
}

function Strokes({ s, save }) {
  const [men, setMen] = useState(s.men_strokes)
  const [women, setWomen] = useState(s.women_strokes)
  const locked = s.strokes_locked
  const changed = Number(men) !== s.men_strokes || Number(women) !== s.women_strokes
  const props = { type: 'number', inputMode: 'decimal', step: 0.5, min: -5, max: 15, style: ui.input, disabled: locked }
  return (
    <>
      <h3 style={ui.sectionTitle}>Sim to outdoor scores</h3>
      <p style={ui.muted}>Strokes added to every sim round. Changing a number updates every score already posted.</p>
      <div style={ui.pair}>
        <Field label="Men"><input {...props} value={men} onChange={(e) => setMen(e.target.value)} /></Field>
        <Field label="Women"><input {...props} value={women} onChange={(e) => setWomen(e.target.value)} /></Field>
      </div>
      <div style={{ ...ui.actions, margin: '0.75rem 0 1rem' }}>
        {!locked && (
          <button style={ui.primaryBtn} disabled={!changed || men === '' || women === ''} onClick={() => save({ men_strokes: Number(men), women_strokes: Number(women) })}>
            Save strokes
          </button>
        )}
        <button style={ui.secondaryBtn} onClick={() => save({ strokes_locked: !locked })}>{locked ? 'Unlock to change' : 'Lock for the off season'}</button>
      </div>
      <h4 style={{ margin: '0 0 0.3rem' }}>Check against fall</h4>
      <CheckText name="Men" check={s.check.men} locked={locked} onUse={() => save({ men_strokes: s.check.men.suggested })} />
      <CheckText name="Women" check={s.check.women} locked={locked} onUse={() => save({ women_strokes: s.check.women.suggested })} />
      <p style={ui.muted}>Each player's first {s.warm_up_rounds} sim rounds are left out while they get used to it.</p>
    </>
  )
}

function Conditions({ s, save }) {
  const [text, setText] = useState(s.conditions || '')
  const [saved, setSaved] = useState(false)
  return (
    <>
      <h3 style={ui.sectionTitle}>Settings for rounds that count</h3>
      <p style={ui.muted}>Shown on every weekly tournament, so everyone sets GSPro the same way.</p>
      <textarea
        rows={3} style={ui.input} value={text} maxLength={500} aria-label="Settings for rounds that count"
        placeholder="Pins, wind, green speed and gimmes" onChange={(e) => { setText(e.target.value); setSaved(false) }}
      />
      <button style={{ ...shared.small, marginTop: '0.5rem' }} onClick={async () => setSaved(await save({ conditions: text }))}>Save settings</button>
      {saved && <span style={{ ...shared.success, marginLeft: '0.75rem' }}>Saved</span>}
    </>
  )
}
