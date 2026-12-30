import { useEffect, useState } from 'react'
import { api } from '../api.js'
import { addDays, mondayOf } from '../bay.js'
import CoursePicker from '../components/CoursePicker.jsx'
import { SimSection, SimTournament } from '../components/SimBoards.jsx'
import { Field, FormActions, ui } from '../components/scheduleUi.jsx'
import { todayIso } from '../scheduleApi.js'
import { shared } from '../ui.js'

// The weekly sim tournaments and the winter's running leaderboards.
export default function WinterTournaments({ player, tournamentId, go, onTeam }) {
  const isCoach = player.role === 'coach'
  const [team, setTeam] = useState(player.team === 'women' ? 'women' : 'men')
  useEffect(() => { onTeam?.(team) }, [team, onTeam]) // the team's photo behind the page
  const [creating, setCreating] = useState(null) // the season and earlier tournaments, while the form is open
  const open = (t) => go('sim-tournament', t ? { tournament: t.id } : {})

  if (tournamentId) return <OneTournament key={tournamentId} id={tournamentId} {...{ player, team, setTeam }} onBack={() => open(null)} />
  if (creating) return <TournamentForm {...creating} onSaved={open} onCancel={() => setCreating(null)} />

  return (
    <div style={ui.page}>
      <h2 style={ui.heading}>Weekly tournament</h2>
      <SimSection api={api} team={team} onTeam={setTeam} meId={player.id} onOpen={open}>
        {(data) => isCoach && (data.season
          ? <button style={shared.secondary} onClick={() => setCreating({ season: data.season, earlier: data.tournaments })}>Add a weekly tournament</button>
          : <p style={ui.muted}>Set the off season's dates under Off Season Settings first.</p>)}
      </SimSection>
    </div>
  )
}

function OneTournament({ id, player, team, setTeam, onBack }) {
  const isCoach = player.role === 'coach'
  const [t, setT] = useState(null)
  const [form, setForm] = useState(null) // 'score' or 'edit'
  const [error, setError] = useState(null)

  useEffect(() => { api(`/sim/tournaments/${id}`).then(setT).catch((err) => setError(err.message)) }, [id])

  if (!t) return <div style={ui.page}><button style={shared.back} onClick={onBack}>← Back</button><p style={error ? ui.error : ui.muted}>{error || 'Loading…'}</p></div>
  if (form === 'score') return <ScoreForm t={t} player={player} onSaved={(next) => { setT(next); setForm(null) }} onCancel={() => setForm(null)} />
  if (form === 'edit') {
    return (
      <TournamentForm
        tournament={t} onCancel={() => setForm(null)} onDeleted={onBack}
        onSaved={() => { setForm(null); api(`/sim/tournaments/${id}`).then(setT).catch((err) => setError(err.message)) }}
      />
    )
  }

  const canPost = isCoach || (t.status === 'live' && ['men', 'women'].includes(player.team))
  const posted = t.scores.some((s) => s.player_id === player.id)
  return (
    <div style={ui.page}>
      <button style={shared.back} onClick={onBack}>← All weeks</button>
      <SimTournament t={t} team={team} onTeam={setTeam} meId={player.id}>
        {canPost && (
          <button style={{ ...shared.primary, marginBottom: 0 }} onClick={() => setForm('score')}>
            {isCoach ? 'Enter or fix a score' : posted ? 'Change my score' : 'Post my score'}
          </button>
        )}
        {isCoach && <button style={shared.secondary} onClick={() => setForm('edit')}>Edit tournament</button>}
        {error && <p style={ui.error} role="alert">{error}</p>}
      </SimTournament>
    </div>
  )
}

const blank = { strokes: '', fairways_hit: '', fairways_total: '', greens_hit: '' }
const numberOrNull = (v) => (v === '' || v == null ? null : Number(v))

function ScoreForm({ t, player, onSaved, onCancel }) {
  const isCoach = player.role === 'coach'
  const [roster, setRoster] = useState(null)
  const [playerId, setPlayerId] = useState(isCoach ? '' : player.id)
  const [round, setRound] = useState(1)
  const [form, setForm] = useState(blank)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const existing = t.scores.find((s) => s.player_id === playerId && s.round_number === round)

  useEffect(() => {
    if (isCoach) api('/team/players').then((all) => setRoster(all.filter((p) => p.role !== 'coach' && p.team))).catch((err) => setError(err.message))
  }, [isCoach])
  useEffect(() => {
    setForm(existing ? Object.fromEntries(Object.keys(blank).map((k) => [k, existing[k] ?? ''])) : blank)
  }, [playerId, round])

  async function run(request) {
    setSaving(true)
    setError(null)
    try {
      onSaved(await request())
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }
  function submit(e) {
    e.preventDefault()
    run(() => api(`/sim/tournaments/${t.id}/scores`, {
      method: 'PUT',
      body: { player_id: playerId, round_number: round, ...Object.fromEntries(Object.entries(form).map(([k, v]) => [k, numberOrNull(v)])) },
    }))
  }
  function remove() {
    if (!window.confirm('Remove this score?')) return
    run(() => api(`/sim/tournaments/${t.id}/scores?round_number=${round}&player_id=${playerId}`, { method: 'DELETE' }))
  }
  const number = (key, label, max, required) => (
    <Field label={label}>
      <input
        type="number" inputMode="numeric" min={key === 'strokes' ? 45 : key === 'fairways_total' ? 1 : 0} max={max} required={required}
        style={ui.input} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      />
    </Field>
  )

  return (
    <form style={ui.page} onSubmit={submit}>
      <h2>{isCoach ? 'Enter a score' : 'Post my score'}</h2>
      <p style={shared.lead}>Enter the 18-hole score exactly as the sim shows it. The app adds the strokes for playing outdoors.</p>
      {isCoach && (
        <Field label="Player">
          <select style={ui.input} value={playerId} onChange={(e) => setPlayerId(e.target.value)} required>
            <option value="">{roster ? 'Pick a player' : 'Loading…'}</option>
            {roster?.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        </Field>
      )}
      {t.num_rounds > 1 && (
        <Field label="Round">
          <select style={ui.input} value={round} onChange={(e) => setRound(Number(e.target.value))}>
            {Array.from({ length: t.num_rounds }, (_, n) => <option key={n} value={n + 1}>Round {n + 1}</option>)}
          </select>
        </Field>
      )}
      {number('strokes', 'Score', 180, true)}
      <div style={ui.pair}>
        {number('fairways_hit', 'Fairways hit', 18)}
        {number('fairways_total', 'Out of', 18)}
      </div>
      {number('greens_hit', 'Greens in regulation, out of 18', 18)}
      <p style={ui.muted}>Fairways and greens are optional. Leave out putts, because gimmes make them too low.</p>
      {error && <p style={ui.error} role="alert">{error}</p>}
      <FormActions saving={saving} saveLabel="Save score" onCancel={onCancel} />
      {existing && <button type="button" style={{ ...ui.dangerBtn, marginTop: '0.75rem' }} disabled={saving} onClick={remove}>Remove this score</button>}
    </form>
  )
}

// A new week starts the Monday after the last one, or this week.
function nextWeek(season, earlier) {
  const latest = earlier.reduce((max, t) => (t.end_date > max ? t.end_date : max), '')
  const thisMonday = mondayOf(todayIso())
  let start = latest ? addDays(mondayOf(latest), 7) : thisMonday
  if (start < thisMonday) start = thisMonday
  if (start < season.start_date || start > season.end_date) start = season.start_date
  const end = addDays(mondayOf(start), 6)
  return { start_date: start, end_date: end > season.end_date ? season.end_date : end }
}

function TournamentForm({ tournament, season, earlier = [], onSaved, onDeleted, onCancel }) {
  const [form, setForm] = useState(() => tournament || {
    name: `Week ${earlier.length + 1}`, course_name: '', num_rounds: 1, men_par: 72, women_par: 72,
    men_rating: '', women_rating: '', notes: '', ...nextWeek(season, earlier),
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [courses, setCourses] = useState([])
  const [filled, setFilled] = useState(null)
  useEffect(() => { api('/courses').then(setCourses).catch(() => {}) }, []) // searching still works without the list
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })

  // The picked tee fills in the course, and that team's par and rating.
  async function pickCourse({ id }) {
    if (!id) return
    setError(null)
    try {
      const c = await api(`/courses/${id}`)
      const side = c.gender === 'female' ? 'women' : 'men'
      const full = c.holes.length === 18
      setForm((f) => ({
        ...f,
        course_name: c.name.replace(/ · [^·]*$/, ''),
        ...(full && { [`${side}_par`]: c.holes.reduce((sum, h) => sum + h.par, 0), [`${side}_rating`]: c.course_rating ?? '' }),
      }))
      const other = side === 'men' ? 'women' : 'men'
      setFilled(full
        ? `Filled in the ${side}'s par and rating from the ${c.tee_name || 'saved'} tee. Pick a ${other}'s tee to fill in theirs.`
        : 'That tee has 9 holes, so enter the par yourself.')
    } catch (err) {
      setError(err.message)
    }
  }
  const input = (key, label, props = {}) => (
    <Field label={label}><input style={ui.input} value={form[key] ?? ''} onChange={set(key)} {...props} /></Field>
  )
  const par = { type: 'number', inputMode: 'numeric', min: 54, max: 80, required: true }
  const rating = { type: 'number', inputMode: 'decimal', min: 50, max: 90, step: 0.1 }

  async function run(request, done) {
    setSaving(true)
    setError(null)
    try {
      done(await request())
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }
  function submit(e) {
    e.preventDefault()
    const body = {
      season_id: tournament?.season_id || season.id, name: form.name, course_name: form.course_name,
      start_date: form.start_date, end_date: form.end_date, num_rounds: Number(form.num_rounds),
      men_par: Number(form.men_par), women_par: Number(form.women_par),
      men_rating: numberOrNull(form.men_rating), women_rating: numberOrNull(form.women_rating), notes: form.notes || null,
    }
    run(() => (tournament
      ? api(`/sim/tournaments/${tournament.id}`, { method: 'PUT', body })
      : api('/sim/tournaments', { method: 'POST', body })), onSaved)
  }
  function remove() {
    const n = tournament.scores.length
    if (!window.confirm(`Delete ${tournament.name}${n ? ` and its ${n} score${n === 1 ? '' : 's'}` : ''}?`)) return
    run(() => api(`/sim/tournaments/${tournament.id}`, { method: 'DELETE' }), onDeleted)
  }

  return (
    <form style={ui.page} onSubmit={submit}>
      <h2>{tournament ? 'Edit tournament' : 'Add a weekly tournament'}</h2>
      {input('name', 'Name', { required: true, maxLength: 80 })}
      <div onKeyDown={(e) => e.key === 'Enter' && e.target.tagName === 'INPUT' && e.preventDefault()}>
        <CoursePicker value="" savedCourses={courses} onSelect={pickCourse} />
      </div>
      {filled && <p style={ui.muted} role="status">{filled}</p>}
      {input('course_name', 'Course name in GSPro', { required: true, maxLength: 120 })}
      <div style={ui.pair}>
        {input('start_date', 'First day', { type: 'date', required: true })}
        {input('end_date', 'Last day', { type: 'date', required: true, min: form.start_date })}
      </div>
      <Field label="Rounds for each player">
        <select style={ui.input} value={form.num_rounds} onChange={set('num_rounds')}>
          {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </Field>
      <div style={ui.pair}>{input('men_par', "Men's par", par)}{input('women_par', "Women's par", par)}</div>
      <div style={ui.pair}>{input('men_rating', "Men's course rating (optional)", rating)}{input('women_rating', "Women's course rating (optional)", rating)}</div>
      {input('notes', 'Notes, such as which tees to play (optional)', { maxLength: 500 })}
      {error && <p style={ui.error} role="alert">{error}</p>}
      <FormActions saving={saving} saveLabel={tournament ? 'Save changes' : 'Add tournament'} onCancel={onCancel} />
      {tournament && <button type="button" style={{ ...ui.dangerBtn, marginTop: '0.75rem' }} disabled={saving} onClick={remove}>Delete tournament</button>}
    </form>
  )
}
