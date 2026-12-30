import { useEffect, useState } from 'react'
import { formatDateRange, formatToPar } from '../scheduleApi.js'
import { colors } from '../theme.js'
import { shared } from '../ui.js'
import { Choice, ui } from './scheduleUi.jsx'

// The sim leaderboards, shared by the app and the athletic department link.

const TEAMS = [{ value: 'men', label: 'Men' }, { value: 'women', label: 'Women' }]
export const STATUS = { live: 'On now', upcoming: 'Coming up', finished: 'Finished' }

function Row({ row, meId, title, sub, value, valueSub }) {
  return (
    <div style={{ ...styles.row, ...(row.player_id === meId ? styles.me : {}) }}>
      <span style={styles.rank}>{row.rank}</span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={shared.rowTitle}>{title}</span>
        <span style={{ ...shared.rowSub, display: 'block' }}>{sub}</span>
      </span>
      <span style={{ textAlign: 'right' }}>
        <span style={shared.score}>{value}</span>
        <span style={{ ...shared.rowSub, display: 'block' }}>{valueSub}</span>
      </span>
    </div>
  )
}

export function TournamentBoard({ tournament: t, team, meId }) {
  const rows = t.boards[team]
  if (rows.length === 0) return <p style={ui.muted}>No scores posted yet.</p>
  return rows.map((r) => (
    <Row
      key={r.player_id} row={r} meId={meId} title={r.full_name}
      sub={`Sim ${t.num_rounds > 1 ? `${r.rounds.map((s) => s ?? '–').join(', ')} = ` : ''}${r.sim_total}`}
      value={formatToPar(r.outdoor_to_par)} valueSub={`${r.outdoor_total} outdoors`}
    />
  ))
}

export function WinterStandings({ api, team, meId }) {
  const [boards, setBoards] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => { api('/sim/standings').then(setBoards).catch((err) => setError(err.message)) }, [api])
  if (error) return <p style={ui.error}>{error}</p>
  if (!boards) return <p style={ui.muted}>Loading…</p>
  if (boards[team].length === 0) return <p style={ui.muted}>No sim scores yet this off season.</p>
  return boards[team].map((r) => (
    <Row
      key={r.player_id} row={r} meId={meId} title={r.full_name}
      sub={`${r.rounds} round${r.rounds === 1 ? '' : 's'} · best ${formatToPar(r.best_to_par)}`}
      value={formatToPar(r.outdoor_to_par)} valueSub="average"
    />
  ))
}

export function TournamentRow({ t, onOpen }) {
  return (
    <button style={{ ...shared.link, borderLeft: `4px solid ${t.status === 'live' ? colors.gold : colors.gray}` }} onClick={() => onOpen(t)}>
      <div style={shared.rowTitle}>{t.name}</div>
      <div style={shared.rowSub}>{STATUS[t.status]} · {formatDateRange(t.start_date, t.end_date)} · {t.course_name}</div>
    </button>
  )
}

// The whole section: the winter's running leaderboard, then every weekly
// tournament. `onOpen` shows one of them.
export function SimSection({ api, team, onTeam, meId, onOpen, children }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => { api('/sim/tournaments').then(setData).catch((err) => setError(err.message)) }, [api])
  const live = data?.tournaments.filter((t) => t.status === 'live') || []
  const rest = data?.tournaments.filter((t) => t.status !== 'live') || []
  return (
    <>
      {error && <p style={ui.error}>{error}</p>}
      {!data && !error && <p style={ui.muted}>Loading…</p>}
      {data && live.length === 0 && <p style={ui.muted}>No tournament is on right now.</p>}
      {live.map((t) => <TournamentRow key={t.id} t={t} onOpen={onOpen} />)}
      {data && children?.(data)}
      <h3 style={ui.sectionTitle}>Off season leaderboard</h3>
      <Choice label="Team" options={TEAMS} value={team} onChange={onTeam} />
      <WinterStandings api={api} team={team} meId={meId} />
      <p style={{ ...ui.muted, marginTop: '0.75rem' }}>
        Average score to par over every weekly tournament, turned into what it would be outdoors.
      </p>
      {rest.length > 0 && <h3 style={ui.sectionTitle}>Other weeks</h3>}
      {rest.map((t) => <TournamentRow key={t.id} t={t} onOpen={onOpen} />)}
    </>
  )
}

// One tournament's heading and leaderboard. `children` adds the app's own
// buttons between them.
export function SimTournament({ t, team, onTeam, meId, children }) {
  const par = t[`${team}_par`]
  return (
    <>
      <h2 style={{ marginBottom: '0.35rem' }}>{t.name}</h2>
      <p style={shared.lead}>
        {STATUS[t.status]} · {formatDateRange(t.start_date, t.end_date)}<br />
        {t.course_name} · par {par}{t.num_rounds > 1 ? ` · ${t.num_rounds} rounds` : ''}
        {t.notes && <><br />{t.notes}</>}
      </p>
      {t.conditions && <p style={styles.conditions}><strong>Sim settings for everyone:</strong> {t.conditions}</p>}
      {children}
      <div style={{ marginTop: '1.25rem' }}>
        <Choice label="Team" options={TEAMS} value={team} onChange={onTeam} />
      </div>
      <TournamentBoard tournament={t} team={team} meId={meId} />
    </>
  )
}

const styles = {
  row: { display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.75rem 0.5rem', borderTop: `1px solid ${colors.grayLight}` },
  me: { background: '#e8f0f7', borderRadius: '0.7rem' },
  rank: { width: '1.6rem', color: colors.textMuted, fontWeight: 700, textAlign: 'center' },
  conditions: { ...shared.row, margin: 0, lineHeight: 1.45 },
}
