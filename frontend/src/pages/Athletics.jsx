import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { athleticsApi } from '../profilesApi.js'
import PlayerProfile from '../components/PlayerProfile.jsx'
import RosterGrid from '../components/RosterGrid.jsx'
import { shortDate, toPar, ui } from '../components/profileStyles.js'
import { colors } from '../theme.js'

const TABS = [
  ['players', 'Players'],
  ['standings', 'Standings'],
  ['lineups', 'Lineups'],
  ['events', 'Events'],
  ['drills', 'Drills'],
]

// The no-login page behind the athletic department link. Everything here goes
// through athleticsApi, which can only read, and only what the server lists.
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
      <div style={ui.page}>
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
  if (!roster) return <div style={ui.page}><div style={ui.card}><p style={ui.muted}>Loading…</p></div></div>
  if (playerId) {
    return <PlayerProfile api={api} playerId={playerId} backLabel="All players" onBack={() => setPlayerId(null)} />
  }

  const count = (team) => roster.filter((p) => p.team === team).length
  return (
    <div style={ui.page}>
      <div style={{ ...ui.card, ...styles.hero }}>
        <img src="/branding/assumption-seal.png" alt="" style={styles.seal} />
        <div>
          <div style={styles.eyebrow}>ATHLETIC DEPARTMENT</div>
          <h1 style={styles.title}>Greyhounds Golf</h1>
          <div style={styles.sub}>{count('men')} men · {count('women')} women · view only</div>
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
            <button key={e.id} style={ui.row} onClick={() => onOpen(e.player_id)}>
              <span><span style={styles.rank}>{e.slot}</span>{e.full_name}</span>
              <span style={ui.rowValue}>{toPar(e.tournament_avg_to_par)}</span>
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
              {[d.category.replace(/_/g, ' '), d.goal].filter(Boolean).join(' · ')}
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
  hero: { display: 'flex', alignItems: 'center', gap: '1rem', background: colors.primary },
  seal: { width: 64, height: 64, objectFit: 'contain' },
  eyebrow: { color: colors.gold, fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.1em' },
  title: { color: colors.white, margin: '0.15rem 0', fontSize: '1.5rem' },
  sub: { color: 'rgba(255,255,255,0.8)', fontSize: '0.85rem' },
  rank: { display: 'inline-block', width: '1.8rem', color: colors.textMuted, fontWeight: 700 },
}
