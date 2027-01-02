import { useEffect, useState } from 'react'
import { api } from '../api.js'
import { addDays } from '../bay.js'
import { Choice, Field, FormActions, ui } from '../components/scheduleUi.jsx'
import { formatDateRange } from '../scheduleApi.js'
import { colors } from '../theme.js'
import { shared } from '../ui.js'

// A score as it is counted, such as "23 of 30" or "42 strokes".
const shown = (test, value) => `${test.signed && value > 0 ? '+' : ''}${value} ${test.max_points ? `of ${test.max_points}` : test.unit}`

const TEAMS = [{ value: 'men', label: 'Men' }, { value: 'women', label: 'Women' }]

// What each team has to do this week and who has done it. Any skills test logged
// Monday to Sunday counts on its own, so there is nothing extra to mark.
export default function WinterCombines({ player, go, onTeam }) {
  const isCoach = player.role === 'coach'
  const [team, setTeam] = useState(player.team === 'women' ? 'women' : 'men')
  useEffect(() => { onTeam?.(team) }, [team, onTeam]) // the team's photo behind the page
  const [week, setWeek] = useState(null) // a Monday; null = this week
  const [data, setData] = useState(null)
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    let active = true
    setData(null)
    setError(null)
    api(`/sim/combines${week ? `?week=${week}` : ''}`)
      .then((d) => active && setData(d))
      .catch((err) => active && setError(err.message))
    return () => { active = false }
  }, [week])

  if (editing && data) {
    return (
      <WeekForm
        key={team} team={team} week={data.week_start} chosen={data.teams[team].combines.map((c) => c.slug)}
        onSaved={(d) => { setData(d); setEditing(false) }} onCancel={() => setEditing(false)}
      />
    )
  }

  const board = data?.teams[team]
  const isThisWeek = data?.week_start === data?.this_week
  const me = board?.players.find((p) => p.player_id === player.id)
  const done = (p) => Object.keys(p.scores).length

  return (
    <div style={ui.page}>
      <h2 style={ui.heading}>Weekly skills tests</h2>
      <Choice label="Team" options={TEAMS} value={team} onChange={setTeam} />
      {error && <p style={ui.error} role="alert">{error}</p>}
      {!data && !error && <p style={ui.muted}>Loading…</p>}
      {data && (
        <>
          <div style={styles.weekHead}>
            <button style={shared.small} onClick={() => setWeek(addDays(data.week_start, -7))} aria-label="Week before">‹</button>
            <strong style={{ color: colors.primaryDark, textAlign: 'center' }}>
              {isThisWeek && <span style={{ display: 'block' }}>This week</span>}
              {formatDateRange(data.week_start, addDays(data.week_start, 6))}
            </strong>
            <button style={shared.small} onClick={() => setWeek(addDays(data.week_start, 7))} aria-label="Week after">›</button>
          </div>

          {board.combines.length === 0 && <p style={ui.muted}>No skills tests are set for the {team} this week.</p>}
          {board.combines.map((c) => {
            const best = me?.scores[c.slug]
            const body = (
              <>
                <div style={shared.rowTitle}>{c.name}</div>
                <div style={shared.rowSub}>
                  {c.category}{me ? ` · ${best != null ? `Done, ${shown(c, best)}` : 'Not done yet'}` : ''}
                </div>
              </>
            )
            return me && isThisWeek
              ? <button key={c.slug} style={shared.link} onClick={() => go('training', { test: c.slug })}>{body}</button>
              : <div key={c.slug} style={shared.row}>{body}</div>
          })}
          {isCoach && (
            <button style={shared.secondary} onClick={() => setEditing(true)}>
              {board.combines.length ? 'Change this list' : 'Set skills tests for this week'}
            </button>
          )}

          {board.combines.length > 0 && (
            <>
              <h3 style={ui.sectionTitle}>Who's done</h3>
              {[...board.players].sort((a, b) => done(b) - done(a)).map((p) => (
                <div key={p.player_id} style={styles.playerRow}>
                  <div style={styles.playerTop}>
                    <strong>{p.full_name}</strong>
                    <span style={{ color: done(p) === board.combines.length ? '#1b6e2f' : colors.textMuted, fontWeight: 650 }}>
                      {done(p)} of {board.combines.length}
                    </span>
                  </div>
                  {done(p) > 0 && (
                    <div style={shared.rowSub}>
                      {board.combines.filter((c) => c.slug in p.scores)
                        .map((c) => `${c.name} ${shown(c, p.scores[c.slug])}`).join(' · ')}
                    </div>
                  )}
                </div>
              ))}
            </>
          )}
        </>
      )}
    </div>
  )
}

function WeekForm({ team, week, chosen, onSaved, onCancel }) {
  const [all, setAll] = useState(null)
  const [picked, setPicked] = useState(chosen)
  const [through, setThrough] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => { api('/program').then((d) => setAll(d.tests)).catch((err) => setError(err.message)) }, [])

  async function submit(e) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      onSaved(await api('/sim/combines', {
        method: 'PUT', body: { team, week_start: week, combines: picked, through: through || null },
      }))
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  const toggle = (slug) => setPicked((p) => (p.includes(slug) ? p.filter((s) => s !== slug) : [...p, slug]))
  const categories = all ? [...new Set(all.map((c) => c.skill))] : []

  return (
    <form style={ui.page} onSubmit={submit}>
      <h2>{team === 'men' ? "Men's" : "Women's"} skills tests</h2>
      <p style={shared.lead}>Week of {formatDateRange(week, addDays(week, 6))}. Tick what every player should do.</p>
      {!all && !error && <p style={ui.muted}>Loading…</p>}
      {categories.map((cat) => (
        <div key={cat}>
          <h3 style={{ margin: '1rem 0 0.4rem' }}>{cat}</h3>
          {all.filter((c) => c.skill === cat).map((c) => (
            <label key={c.slug} style={styles.check}>
              <input type="checkbox" style={styles.box} checked={picked.includes(c.slug)} onChange={() => toggle(c.slug)} />
              {c.name}
            </label>
          ))}
        </div>
      ))}
      <Field label="Use the same list every week through (optional)">
        <input type="date" style={ui.input} value={through} min={week} onChange={(e) => setThrough(e.target.value)} />
      </Field>
      {through && <p style={ui.muted}>This replaces anything already set for those weeks.</p>}
      {error && <p style={ui.error} role="alert">{error}</p>}
      <FormActions saving={saving} saveLabel="Save" onCancel={onCancel} />
    </form>
  )
}

const styles = {
  weekHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '0.25rem 0 0.9rem' },
  playerRow: { padding: '0.7rem 0', borderTop: `1px solid ${colors.grayLight}` },
  playerTop: { display: 'flex', justifyContent: 'space-between', gap: '0.75rem' },
  check: { display: 'flex', alignItems: 'center', gap: '0.7rem', minHeight: 44 },
  box: { width: 22, height: 22, flexShrink: 0 },
}
