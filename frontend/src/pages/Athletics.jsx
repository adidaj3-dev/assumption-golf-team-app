import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { athleticsApi } from '../api.js'
import BayCalendar from '../components/BayCalendar.jsx'
import PlayerProfile from '../components/PlayerProfile.jsx'
import { SimSection, SimTournament } from '../components/SimBoards.jsx'
import RosterGrid from '../components/RosterGrid.jsx'
import { shortDate, toPar, ui } from '../components/profileStyles.js'
import { endStamp } from '../bay.js'
import { finishText, formatDateRange, formatDay } from '../scheduleApi.js'
import { colors } from '../theme.js'

const TABS = [
  ['players', 'Players'],
  ['bay', 'Sim Bay'],
  ['winter', 'Off Season'],
  ['schedule', 'Tournaments'],
  ['standings', 'Standings'],
  ['lineups', 'Lineups'],
  ['events', 'Events'],
  ['drills', 'Drills'],
]

// The no-login page behind the athletic department link. Everything here goes
// through athleticsApi, and the server only answers the pages it lists. The one
// thing that can be changed from here is booking open time in the sim bay.
export default function Athletics() {
  const { token } = useParams()
  const api = useMemo(() => athleticsApi(token), [token])
  const [roster, setRoster] = useState(null)
  const [error, setError] = useState(null)
  const [tab, setTab] = useState('players')
  const [playerId, setPlayerId] = useState(null)

  useEffect(() => {
    setRoster(null)
    setError(null)
    api('/profiles').then(setRoster).catch(setError)
  }, [api])

  if (error) {
    return (
      <div style={styles.page}>
        <div style={ui.card}>
          <p style={ui.muted}>
            {error.status === 404
              ? "This link isn't active. Check that you have the full link, or ask Coach Drown for a new one."
              : error.message}
          </p>
        </div>
      </div>
    )
  }
  if (!roster) return <div style={styles.page}><div style={ui.card}><p style={ui.muted}>Loading…</p></div></div>
  if (playerId) {
    return <PlayerProfile api={api} playerId={playerId} backLabel="All players" onBack={() => setPlayerId(null)} />
  }

  const count = (team) => roster.filter((p) => p.team === team).length
  return (
    <div style={styles.page}>
      <div style={{ ...ui.card, ...styles.hero }}>
        <img src="/branding/assumption-seal.png" alt="" style={styles.seal} />
        <div>
          <div style={styles.eyebrow}>ATHLETIC DEPARTMENT</div>
          <h1 style={styles.title}>Greyhounds Golf</h1>
          <div style={styles.sub}>{count('men')} men · {count('women')} women</div>
        </div>
      </div>
      <div style={ui.tabs} role="tablist">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            style={{ ...ui.tab, ...(tab === key ? ui.tabActive : {}) }}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'players' && <RosterGrid players={roster} onOpen={(p) => setPlayerId(p.id)} />}
      {tab === 'bay' && <Bay api={api} />}
      {tab === 'winter' && <Winter api={api} />}
      {tab === 'schedule' && <Schedule api={api} />}
      {tab === 'standings' && <Standings api={api} onOpen={setPlayerId} />}
      {tab === 'lineups' && <Lineups api={api} onOpen={setPlayerId} />}
      {tab === 'events' && <Events api={api} />}
      {tab === 'drills' && <Drills api={api} />}
    </div>
  )
}

// Loads one path and shows loading, error and empty states the same way.
function Section({ api, path, title, empty, children }) {
  const [state, setState] = useState({})
  useEffect(() => {
    let active = true
    setState({})
    api(path)
      .then((data) => active && setState({ data }))
      .catch((err) => active && setState({ error: err.message }))
    return () => { active = false }
  }, [api, path])

  return (
    <div style={ui.card}>
      <h3 style={ui.h3}>{title}</h3>
      {state.error && <p style={ui.error}>{state.error}</p>}
      {!state.data && !state.error && <p style={ui.muted}>Loading…</p>}
      {state.data && (state.data.length === 0 ? <p style={ui.muted}>{empty}</p> : children(state.data))}
    </div>
  )
}

function TeamPicker({ team, onChange }) {
  return (
    <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.9rem' }}>
      {[['men', "Men's Team"], ['women', "Women's Team"]].map(([key, label]) => (
        <button
          key={key}
          aria-pressed={team === key}
          style={{ ...ui.tab, flex: 1, ...(team === key ? ui.tabActive : {}) }}
          onClick={() => onChange(key)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

// There is no login here, so whoever books gives a name, and only this browser
// keeps the key that cancels it.
const KEYS = 'bay-booking-keys'
function savedKeys() {
  try {
    return JSON.parse(localStorage.getItem(KEYS)) || {}
  } catch {
    return {}
  }
}
function saveKeys(keys) {
  try {
    localStorage.setItem(KEYS, JSON.stringify(keys))
  } catch {
    // private browsing: they'd ask the coach to cancel instead
  }
}

function Bay({ api }) {
  const [version, setVersion] = useState(0)
  const [form, setForm] = useState(null)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })

  async function run(request) {
    setSaving(true)
    setError(null)
    try {
      await request()
      setForm(null)
      setVersion((v) => v + 1)
    } catch (err) {
      setError(err.message)
    }
    setSaving(false)
  }
  function book(e) {
    e.preventDefault()
    run(async () => {
      const { id, key } = await api('/sim/bay', {
        method: 'POST',
        body: { name: form.name, notes: form.notes || null, start: `${form.day}T${form.start}`, end: endStamp(form.day, form.start, form.end) },
      })
      saveKeys({ ...savedKeys(), [id]: key })
    })
  }
  function cancel(b) {
    if (window.confirm('Cancel this booking?')) {
      run(() => api(`/sim/bay/${b.id}/cancel`, { method: 'POST', body: { key: savedKeys()[b.id] } }))
    }
  }

  if (form) {
    return (
      <form style={ui.card} onSubmit={book}>
        <h3 style={ui.h3}>Book the sim bay, {formatDay(form.day)}</h3>
        <label style={styles.field}>Your name<input style={ui.input} value={form.name} onChange={set('name')} maxLength={80} required /></label>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.75rem' }}>
          <label style={styles.field}>From<input type="time" style={ui.input} value={form.start} onChange={set('start')} required /></label>
          <label style={styles.field}>To<input type="time" style={ui.input} value={form.end} onChange={set('end')} required /></label>
        </div>
        <label style={styles.field}>Note (optional)<input style={ui.input} value={form.notes} onChange={set('notes')} maxLength={500} /></label>
        <p style={ui.muted}>To cancel later, open this page on the same phone or computer, or ask Coach Drown.</p>
        {error && <p style={ui.error} role="alert">{error}</p>}
        <div style={{ display: 'flex', gap: '0.6rem', marginTop: '0.9rem' }}>
          <button style={ui.primaryBtn} disabled={saving}>{saving ? 'Booking…' : 'Book it'}</button>
          <button type="button" style={ui.secondaryBtn} onClick={() => { setForm(null); setError(null) }}>Back</button>
        </div>
      </form>
    )
  }
  const keys = savedKeys()
  return (
    <div style={ui.card}>
      <h3 style={ui.h3}>Sim bay schedule</h3>
      {error && <p style={ui.error} role="alert">{error}</p>}
      <BayCalendar
        api={api} version={version} canCancel={(b) => b.id in keys} onCancel={cancel}
        onBook={(slot) => setForm({ day: slot.start.slice(0, 10), start: slot.start.slice(11), end: '', name: '', notes: '' })}
      >
        {(bay) => bay && (
          <p style={ui.muted}>
            {bay.open_through ? `Open times can be booked through ${formatDay(bay.open_through)}.` : "Booking isn't open yet. Coach Drown opens it once the team schedule is set."}
          </p>
        )}
      </BayCalendar>
    </div>
  )
}

function Winter({ api }) {
  const [team, setTeam] = useState('men')
  const [open, setOpen] = useState(null)
  const [error, setError] = useState(null)
  if (open) {
    return (
      <div style={ui.card}>
        <button style={ui.back} onClick={() => setOpen(null)}>← All weeks</button>
        <SimTournament t={open} team={team} onTeam={setTeam} />
      </div>
    )
  }
  return (
    <div style={ui.card}>
      <h3 style={ui.h3}>Weekly sim tournaments</h3>
      {error && <p style={ui.error}>{error}</p>}
      <SimSection
        api={api} team={team} onTeam={setTeam}
        onOpen={(t) => api(`/sim/tournaments/${t.id}`).then(setOpen).catch((err) => setError(err.message))}
      />
    </div>
  )
}

function Schedule({ api }) {
  const [team, setTeam] = useState('men')
  return (
    <>
      <TeamPicker team={team} onChange={setTeam} />
      <Section api={api} path="/schedule/tournaments" title="Tournament results" empty="No tournaments yet.">
        {(all) => {
          const rows = all.filter((t) => t.team === team)
          if (rows.length === 0) return <p style={ui.muted}>No tournaments yet.</p>
          return rows.map((t) => (
            <div key={t.id} style={ui.row}>
              <span>
                <span style={ui.rowTitle}>{t.name}</span>
                <span style={{ ...ui.rowSub, display: 'block' }}>
                  {[formatDateRange(t.start_date, t.end_date), t.course_name, t.location].filter(Boolean).join(' · ')}
                </span>
                {t.result_notes && <span style={{ ...ui.rowSub, display: 'block' }}>{t.result_notes}</span>}
                <span style={styles.links}>
                  {t.recap_url && <a href={t.recap_url} target="_blank" rel="noreferrer" style={styles.link}>Recap</a>}
                  {t.results_url && <a href={t.results_url} target="_blank" rel="noreferrer" style={styles.link}>Full results</a>}
                </span>
              </span>
              <span style={{ ...ui.rowValue, textAlign: 'right' }}>
                {t.status === 'cancelled' ? 'Cancelled' : finishText(t) || '—'}
                {t.team_to_par != null && <span style={{ ...ui.rowSub, display: 'block' }}>{toPar(t.team_to_par)}</span>}
              </span>
            </div>
          ))
        }}
      </Section>
    </>
  )
}

function Standings({ api, onOpen }) {
  const [team, setTeam] = useState('men')
  const boards = [
    ['Scoring average, all rounds', `/round-leaderboard?team=${team}&round_type=individual`, (e) => toPar(e.scoring_avg_to_par)],
    ['Qualifying average', `/round-leaderboard?team=${team}&round_type=qualifier`, (e) => toPar(e.scoring_avg_to_par)],
    ['Practice combines', `/combine-standings?team=${team}`, (e) => (e.combine_score_pct == null ? '—' : `${e.combine_score_pct}%`)],
  ]
  return (
    <>
      <TeamPicker team={team} onChange={setTeam} />
      {boards.map(([title, path, value]) => (
        <Section key={title} api={api} path={path} title={title} empty="No players yet.">
          {(rows) => rows.map((e) => {
            const shown = value(e)
            return (
              <button key={e.player_id} style={ui.row} onClick={() => onOpen(e.player_id)}>
                <span><span style={styles.rank}>{shown === '—' ? '' : e.rank}</span>{e.full_name}</span>
                <span style={ui.rowValue}>{shown}</span>
              </button>
            )
          })}
        </Section>
      ))}
    </>
  )
}

function Lineups({ api, onOpen }) {
  const [team, setTeam] = useState('men')
  const [open, setOpen] = useState(null)
  return (
    <>
      <TeamPicker team={team} onChange={(t) => { setTeam(t); setOpen(null) }} />
      <Section api={api} path={`/lineups?team=${team}`} title="Tournament lineups" empty="No lineups yet.">
        {(rows) => rows.map((l) => (
          <button key={l.id} style={ui.row} onClick={() => setOpen(l)}>
            <span>
              <span style={ui.rowTitle}>{l.name}</span>
              <span style={{ ...ui.rowSub, display: 'block' }}>{l.course_name}</span>
            </span>
            <span style={ui.muted}>View</span>
          </button>
        ))}
      </Section>
      {open && (
        <Section api={api} path={`/lineups/${open.id}`} title={open.name} empty="">
          {(lineup) => lineup.entries.length === 0 ? <p style={ui.muted}>No players picked yet.</p> : lineup.entries.map((e) => (
            <button key={e.player_id} style={ui.row} onClick={() => onOpen(e.player_id)}>
              <span>
                <span style={styles.rank}>{e.slot}</span>{e.full_name}
                <span style={{ ...ui.rowSub, display: 'block', marginLeft: '1.8rem' }}>{e.category}</span>
              </span>
              <span style={{ ...ui.rowValue, textAlign: 'right' }}>
                {toPar(e.tournament_avg_to_par ?? e.qualifier_to_par)}
                <span style={{ ...ui.rowSub, display: 'block' }}>
                  {e.tournament_avg_to_par != null ? 'tournament average' : 'qualifier'}
                </span>
              </span>
            </button>
          ))}
        </Section>
      )}
    </>
  )
}

function Events({ api }) {
  const [open, setOpen] = useState(null)
  return (
    <>
      <Section api={api} path="/events" title="Team events" empty="No events yet.">
        {(rows) => rows.map((e) => (
          <button key={e.id} style={ui.row} onClick={() => setOpen(e)}>
            <span>
              <span style={ui.rowTitle}>{e.name}</span>
              <span style={{ ...ui.rowSub, display: 'block' }}>
                {[e.event_date && shortDate(e.event_date), e.format_label, e.course_name].filter(Boolean).join(' · ')}
              </span>
            </span>
            <span style={ui.muted}>Results</span>
          </button>
        ))}
      </Section>
      {open && (
        <Section api={api} path={`/events/${open.id}/leaderboard`} title={open.name} empty="">
          {(data) => <EventResults data={data} />}
        </Section>
      )}
    </>
  )
}

function EventResults({ data }) {
  if (data.team_a) {
    const cup = data.format_type === 'greyhound_cup'
    const leader = data.status > 0 ? data.team_a : data.team_b
    return (
      <>
        <div style={ui.row}><span>{data.team_a} vs. {data.team_b}</span></div>
        <div style={ui.row}>
          <span>Thru {data.thru} of {data.total_holes}</span>
          <span style={ui.rowValue}>
            {cup ? `${data.cup_points_a} – ${data.cup_points_b}` : data.status === 0 ? 'All square' : `${leader} ${Math.abs(data.status)} up`}
          </span>
        </div>
      </>
    )
  }
  const rows = data.leaderboard || []
  if (rows.length === 0) return <p style={ui.muted}>No scores yet.</p>
  return rows.map((r, i) => (
    <div key={i} style={ui.row}>
      <span>{r.player_name || r.team_name}</span>
      <span style={ui.rowValue}>
        {r.points != null ? `${r.points} pts` : r.skins != null ? `${r.skins} skins` : toPar(r.team_name ? r.team_score_to_par : r.score_to_par)}
      </span>
    </div>
  ))
}

function Drills({ api }) {
  return (
    <Section api={api} path="/drills" title="Drill library" empty="No drills yet.">
      {(rows) => rows.map((d) => (
        <div key={d.id} style={ui.row}>
          <span>
            <span style={ui.rowTitle}>{d.title}</span>
            <span style={{ ...ui.rowSub, display: 'block' }}>
              {[d.category.replace(/_/g, ' '), d.problem ? `Fixes: ${d.problem}` : d.goal].filter(Boolean).join(' · ')}
            </span>
          </span>
          {d.video_url && (
            <a href={d.video_url} target="_blank" rel="noreferrer" style={{ color: colors.primary, fontWeight: 600 }}>Video</a>
          )}
        </div>
      ))}
    </Section>
  )
}

const styles = {
  page: { ...ui.page, padding: '0 0.75rem 2rem' },
  hero: { display: 'flex', alignItems: 'center', gap: '1rem', background: colors.primary },
  seal: { width: 64, height: 64, objectFit: 'contain' },
  eyebrow: { color: colors.gold, fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.1em' },
  title: { color: colors.white, margin: '0.15rem 0', fontSize: '1.5rem' },
  sub: { color: 'rgba(255,255,255,0.8)', fontSize: '0.85rem' },
  field: { display: 'block', marginTop: '0.8rem', fontWeight: 650 },
  links: { display: 'flex', gap: '1rem' },
  link: { color: colors.primary, fontSize: '0.85rem', fontWeight: 600 },
  rank: { display: 'inline-block', width: '1.8rem', color: colors.textMuted, fontWeight: 700 },
}
