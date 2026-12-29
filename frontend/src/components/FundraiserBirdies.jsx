import { useEffect, useState } from 'react'
import { api } from '../api.js'
import { formatDay, todayIso } from '../scheduleApi.js'
import { shared } from '../ui.js'
import { useSaving } from './fundraiserUi.jsx'
import { Field, FormActions, ui } from './scheduleUi.jsx'

// Birdies and eagles, one tournament at a time.
export default function FundraiserBirdies({ data, send }) {
  const [editing, setEditing] = useState(null) // { tournament, played_on }, or {} for a new one

  if (editing) return <BirdieForm data={data} send={send} event={editing} onDone={() => setEditing(null)} />
  const events = Object.values(Object.fromEntries(data.birdies.map((b) => [`${b.played_on} ${b.tournament}`, b])))
    .sort((a, b) => b.played_on.localeCompare(a.played_on))
  const count = (ev, field) => data.birdies
    .filter((b) => b.tournament === ev.tournament && b.played_on === ev.played_on).reduce((n, b) => n + b[field], 0)
  return (
    <>
      <p style={ui.muted}>Eagles count double. Saving updates every pledge and the public leaderboard.</p>
      <button style={shared.primary} onClick={() => setEditing({})}>Enter a tournament's birdies</button>
      {events.length === 0 && <p style={ui.muted}>No birdies entered yet.</p>}
      {events.map((ev) => (
        <button key={`${ev.played_on} ${ev.tournament}`} style={shared.link} onClick={() => setEditing(ev)}>
          <span style={{ ...ui.cardName, display: 'block' }}>{ev.tournament}</span>
          <span style={{ ...ui.cardMeta, display: 'block' }}>
            {formatDay(ev.played_on)} · {count(ev, 'birdies')} birdies, {count(ev, 'eagles')} eagles{ev.is_sample ? ' · Sample' : ''}
          </span>
        </button>
      ))}
    </>
  )
}

function BirdieForm({ data, send, event, onDone }) {
  const existing = !!event.tournament
  const [tournament, setTournament] = useState(event.tournament || '')
  const [playedOn, setPlayedOn] = useState(event.played_on || todayIso())
  const [schedule, setSchedule] = useState([])
  const [saving, run] = useSaving()
  const saved = Object.fromEntries(data.birdies
    .filter((b) => b.tournament === event.tournament && b.played_on === event.played_on).map((b) => [b.person_id, b]))
  const players = data.people.filter((p) => p.kind === 'player' && (!p.hidden || saved[p.id]))
  const [counts, setCounts] = useState(() => Object.fromEntries(players.map((p) =>
    [p.id, { birdies: saved[p.id]?.birdies ?? '', eagles: saved[p.id]?.eagles ?? '' }])))

  // Names from the season schedule, to pick instead of type.
  useEffect(() => {
    if (!existing) api('/schedule/tournaments').then(setSchedule).catch(() => {})
  }, [existing])

  function pick(name) {
    setTournament(name)
    const known = schedule.find((t) => t.name === name)
    if (known) setPlayedOn(known.start_date)
  }
  const set = (id, field, value) => setCounts((c) => ({ ...c, [id]: { ...c[id], [field]: value } }))

  async function submit(e) {
    e.preventDefault()
    // Blank for someone who has nothing saved means they didn't play.
    const entries = Object.entries(counts)
      .filter(([id, c]) => saved[id] || c.birdies !== '' || c.eagles !== '')
      .map(([person_id, c]) => ({ person_id, birdies: Number(c.birdies), eagles: Number(c.eagles) }))
    if (await run(() => send('/birdies', { method: 'PUT', body: { tournament, played_on: playedOn, entries } }))) onDone()
  }
  async function remove() {
    const query = new URLSearchParams({ tournament: event.tournament, played_on: event.played_on })
    if (window.confirm(`Delete every birdie from ${event.tournament}?`)
      && await run(() => send(`/birdies?${query}`, { method: 'DELETE' }))) onDone()
  }

  const box = { ...ui.input, width: '4.6rem', textAlign: 'center' }
  const names = [...new Set(schedule.map((t) => t.name))]
  return (
    <form onSubmit={submit}>
      <h3 style={ui.sectionTitle}>{existing ? event.tournament : "Enter a tournament's birdies"}</h3>
      {existing ? <p style={ui.muted}>{formatDay(event.played_on)}</p> : (
        <>
          <Field label="Tournament">
            <input required maxLength={200} list="fundraiser-tournaments" style={ui.input} value={tournament} onChange={(e) => pick(e.target.value)} />
          </Field>
          <datalist id="fundraiser-tournaments">{names.map((n) => <option key={n} value={n} />)}</datalist>
          <Field label="First day"><input type="date" required style={ui.input} value={playedOn} onChange={(e) => setPlayedOn(e.target.value)} /></Field>
        </>
      )}
      <table style={{ width: '100%', marginTop: '1rem', borderCollapse: 'collapse' }}>
        <thead><tr><th style={{ textAlign: 'left' }}>Player</th><th>Birdies</th><th>Eagles</th></tr></thead>
        <tbody>
          {players.map((p) => (
            <tr key={p.id}>
              <td style={{ paddingRight: '0.5rem', fontWeight: 600 }}>{p.name}</td>
              {[['birdies', 72], ['eagles', 36]].map(([field, max]) => (
                <td key={field} style={{ padding: '0.25rem', textAlign: 'center' }}>
                  <input
                    type="number" inputMode="numeric" min={0} max={max} step={1} style={box} aria-label={`${p.name}, ${field}`}
                    value={counts[p.id][field]} onChange={(e) => set(p.id, field, e.target.value)}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <FormActions saving={saving} saveLabel="Save birdies" onCancel={onDone} />
      {existing && <button type="button" style={ui.dangerBtn} onClick={remove}>Delete this tournament's birdies</button>}
    </form>
  )
}
