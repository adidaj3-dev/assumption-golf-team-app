import { useEffect, useState } from 'react'
import { api } from '../api.js'
import { formatScore } from './TestPage.jsx'

const STATUS = {
  passed: 'Passed', failed: 'Not passed', open: 'Ready', locked: 'Locked', closed: 'Not this day', upcoming: 'To do', missed: 'Not taken',
}
export const longDate = (day) => new Date(`${day}T12:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })

// The chosen player's test days, and for the coach, setting them up.
// onStart(day, slug) opens a test for its one real try.
export default function TestDay({ program, tests, player, onStart }) {
  const { players, who, progress, reload } = tests
  const [editing, setEditing] = useState(null) // a day, or {} for a new one
  const [error, setError] = useState(null)
  const isCoach = player.role === 'coach'

  if (editing) {
    return <DayForm day={editing} program={program} players={players} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); reload() }} />
  }

  async function giveBack(id) {
    if (!window.confirm('Delete this score? They get their try back.')) return
    setError(null)
    try {
      await api(`/program/official/${id}`, { method: 'DELETE' })
      reload()
    } catch (err) {
      setError(err.message)
    }
  }

  const days = progress?.days || []
  const today = days.filter((d) => d.is_today)
  const next = days.filter((d) => !d.is_today && d.tests.some((t) => t.status === 'upcoming'))
  const past = days.filter((d) => !today.includes(d) && !next.includes(d)).reverse()
  const show = (day) => (
    <Day key={day.id} day={day} program={program} progress={progress} player={player} onStart={onStart} onDelete={isCoach ? giveBack : null} />
  )
  return (
    <>
      {error && <p className="card error" role="alert">{error}</p>}
      {isCoach && <Schedule program={program} players={players} onEdit={setEditing} />}
      {!who && <p className="card">Choose a player above to enter their scores.</p>}
      {who && !progress && <p className="card">Loading…</p>}
      {progress && !today.length && !next.length && (
        <section className="card">
          <h2>No test day set</h2>
          <p>{isCoach ? `Add one above for ${progress.full_name}.` : 'The coach sets the next one. Until then, get ready on the Practice tab.'}</p>
        </section>
      )}
      {today.map(show)}
      {next.map(show)}
      {past.length > 0 && <h2 className="card">Earlier test days</h2>}
      {past.map(show)}
      <section className="card">
        <h3>How a test day works</h3>
        <ul className="plain-list">
          <li>You get one try at each skills test. Reach the points you need and it stays passed.</li>
          <li>Miss one and it locks until the coach gives you another test day.</li>
          <li>Pass all six and the playing test opens. Pass that too and you move up.</li>
          <li>A partner or the coach enters your scores.</li>
        </ul>
      </section>
    </>
  )
}

function Day({ day, program, progress, player, onStart, onDelete }) {
  const own = player.role !== 'coach' && progress.id === player.id
  const { now } = progress
  const active = day.is_today || day.tests.some((t) => t.status === 'upcoming')
  const canStart = (t) => !own && (t.status === 'open' || (t.status === 'missed' && player.role === 'coach'))
  return (
    <section className="card">
      <h2>{day.is_today ? 'Test day today' : longDate(day.day)}</h2>
      <p>
        <strong>{program.sets.find((s) => s.key === day.set_key)?.name}</strong>
        {active && now && ` for ${progress.full_name}. ${now.needed} points passes: ${now.division}${now.stamp ? ` ${now.stamp}` : ''} level.`}
      </p>
      {day.note && <p>{day.note}</p>}
      {own && day.is_today && <p className="note">Have a partner pick your name on their phone and enter your scores.</p>}
      <ul className="rows">
        {day.tests.map(({ test: slug, status, result }) => {
          const test = program.tests.find((t) => t.slug === slug)
          return (
            <li key={slug} className="line">
              <span className="main">
                <strong>{test.name}</strong>
                <span className="soft">
                  {test.skill === 'Playing tests' ? 'Playing test' : test.skill}
                  {result && `: ${formatScore(test, result.score)} ${test.unit}, ${result.level_points} of ${result.needed} points`}
                  {status === 'locked' && ': opens when all six are passed'}
                </span>
              </span>
              {result && onDelete && <button className="plain" onClick={() => onDelete(result.id)}>Delete</button>}
              {canStart({ status })
                ? <button className="go" onClick={() => onStart(day, slug)} aria-label={`Start ${test.name}`}>Start</button>
                : <span className={`stamp${status === 'passed' ? ' on' : ''}`}>{STATUS[status]}</span>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

const whoFor = (day, players) => {
  if (!day.player_ids) return { men: 'Men', women: 'Women', all: 'Both teams' }[day.team]
  const names = day.player_ids.map((id) => players.find((p) => p.id === id)?.full_name).filter(Boolean)
  return names.length > 3 ? `${names.length} players` : names.join(', ')
}

function Schedule({ program, players, onEdit }) {
  const [days, setDays] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => { api('/program/days').then(setDays).catch((err) => setError(err.message)) }, [])
  return (
    <section className="card">
      <div className="head"><h2>Test days</h2><button className="go" onClick={() => onEdit({})}>Add a test day</button></div>
      {error && <p className="error" role="alert">{error}</p>}
      {days?.length === 0 && <p>None yet. Nobody can move up until you add one.</p>}
      <ul className="rows">
        {days && [...days].reverse().map((d) => (
          <li key={d.id} className="line">
            <span className="main">
              <strong>{longDate(d.day)}</strong>
              <span className="soft">{whoFor(d, players)}. {program.sets.find((s) => s.key === d.set_key)?.name}{d.playing_open ? '' : ', no playing test'}</span>
            </span>
            <button className="plain" onClick={() => onEdit(d)}>Change</button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function DayForm({ day, program, players, onSaved, onCancel }) {
  const [form, setForm] = useState({
    day: day.day || '', set_key: day.set_key || 'winter', who: day.player_ids ? 'players' : day.team || 'all',
    player_ids: day.player_ids || [], playing_open: day.playing_open ?? true, note: day.note || '',
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const set = (field, value) => setForm((f) => ({ ...f, [field]: value }))
  const toggle = (id) => set('player_ids', form.player_ids.includes(id) ? form.player_ids.filter((p) => p !== id) : [...form.player_ids, id])
  const picked = form.who === 'players'

  async function send(method) {
    setSaving(true)
    setError(null)
    const { who, ...rest } = form
    try {
      await api(`/program/days${day.id ? `/${day.id}` : ''}`, {
        method, ...(method === 'DELETE' ? {} : { body: { ...rest, team: picked ? null : who, player_ids: picked ? form.player_ids : [] } }),
      })
      onSaved()
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); send(day.id ? 'PUT' : 'POST') }}>
      <button type="button" className="plain" onClick={onCancel}>← Back</button>
      <h2 className="after-back">{day.id ? 'Change test day' : 'Add a test day'}</h2>
      <label>Date<input type="date" required value={form.day} onChange={(e) => set('day', e.target.value)} /></label>
      <label>Tests
        <select value={form.set_key} onChange={(e) => set('set_key', e.target.value)}>
          {program.sets.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
        </select>
      </label>
      <p className="soft" style={{ marginTop: '0.5rem' }}>{program.sets.find((s) => s.key === form.set_key).tests.map((slug) => program.tests.find((t) => t.slug === slug).name).join(', ')}</p>
      <label>Who it is for
        <select value={form.who} onChange={(e) => set('who', e.target.value)}>
          <option value="all">Both teams</option><option value="men">Men</option><option value="women">Women</option><option value="players">Players I pick</option>
        </select>
      </label>
      {picked && players.filter((p) => p.team).map((p) => (
        <label className="check" key={p.id}>
          <input type="checkbox" checked={form.player_ids.includes(p.id)} onChange={() => toggle(p.id)} />{p.full_name}
        </label>
      ))}
      <label className="check" style={{ marginTop: '0.8rem' }}>
        <input type="checkbox" checked={form.playing_open} onChange={(e) => set('playing_open', e.target.checked)} />
        Anyone who has passed all six can take the playing test
      </label>
      <label>Note (optional)<input maxLength={300} value={form.note} onChange={(e) => set('note', e.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="go wide" disabled={saving || !form.day || (picked && !form.player_ids.length)}>{saving ? 'Saving…' : 'Save'}</button>
      {day.id && <button type="button" className="plain" style={{ marginTop: '0.6rem' }} disabled={saving} onClick={() => send('DELETE')}>Delete this test day</button>}
    </form>
  )
}
