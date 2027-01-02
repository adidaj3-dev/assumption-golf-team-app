import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient.js'
import Lineup from './Lineup.jsx'
import { LineupBoard, QualifierResults } from '../components/LineupBoard.jsx'
import { colors } from '../theme.js'
import { Choice } from '../components/scheduleUi.jsx'
import { shared, tone } from '../ui.js'

const API_BASE = import.meta.env.VITE_API_BASE

const SECTIONS = [
  {
    key: 'individual',
    title: 'Individual Standings',
    subtitle: 'Scoring average across every completed round',
    endpoint: '/round-leaderboard',
    roundType: 'individual',
  },
  {
    key: 'qualifier',
    title: 'Qualifier Leaderboard',
    subtitle: 'Scoring average from qualifiers and rounds the coach counts',
    endpoint: '/round-leaderboard',
    roundType: 'qualifier',
  },
  {
    key: 'combine',
    title: 'Skills Test Standings',
    subtitle: 'Average level on every skills test done. 100 is the Tour average',
    endpoint: '/combine-standings',
    hasTiers: true,
  },
]

async function authedFetch(path) {
  const { data: sessionData } = await supabase.auth.getSession()
  const token = sessionData.session?.access_token
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

const TEAMS = [{ value: 'men', label: 'Men' }, { value: 'women', label: 'Women' }]

// Pick a team, then a board. onTeam tells the shell which photo to show.
export default function Standings({ player, onTeam }) {
  const [team, setTeam] = useState(player?.team === 'women' ? 'women' : 'men')
  const [open, setOpen] = useState(null) // a SECTIONS key, 'lineup', 'manage', or null for the list

  useEffect(() => { onTeam?.(team, open) }, [team, open, onTeam])

  if (open === 'manage') return <Lineup onBack={() => setOpen(null)} onTeam={onTeam} />

  const teamName = team === 'men' ? "Men's" : "Women's"
  const section = SECTIONS.find((s) => s.key === open)

  return (
    <div className="on-photo" style={styles.page}>
      {open && <button style={styles.linkBtn} onClick={() => setOpen(null)}>← Back</button>}
      <h2>{open ? `${teamName} ${section?.title || 'Lineup'}` : 'Standings'}</h2>
      <Choice label="Team" options={TEAMS} value={team} onChange={setTeam} />

      {!open && (
        <>
          <Link title="Lineup" note="The current starting lineup and individuals" onClick={() => setOpen('lineup')} />
          {SECTIONS.map((s) => <Link key={s.key} title={s.title} note={s.subtitle} onClick={() => setOpen(s.key)} />)}
          {player?.role === 'coach' && (
            <button style={styles.manageBtn} onClick={() => setOpen('manage')}>Manage lineups</button>
          )}
        </>
      )}
      {open === 'lineup' && <TeamLineup key={team} team={team} />}
      {section && <Board key={`${section.key}-${team}`} section={section} team={team} />}
    </div>
  )
}

function Link({ title, note, onClick }) {
  return (
    <button style={shared.link} onClick={onClick}>
      <div style={shared.rowTitle}>{title}</div>
      <div style={shared.rowSub}>{note}</div>
    </button>
  )
}

function useLoad(path) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    let active = true
    setData(null)
    setError(null)
    authedFetch(path).then((d) => active && setData(d)).catch((err) => active && setError(err.message))
    return () => { active = false }
  }, [path])
  return { data, error }
}

function TeamLineup({ team }) {
  const { data: lineups, error } = useLoad(`/lineups?team=${team}`)
  if (error) return <p style={styles.error}>{error}</p>
  if (!lineups) return <p>Loading…</p>
  if (lineups.length === 0) return <p style={styles.muted}>No lineup set yet for this team.</p>
  return (
    <>
      <LineupPreview lineupId={lineups[0].id} />
      {lineups.length > 1 && (
        <p style={styles.muted}>{lineups.length - 1} earlier tournament lineup{lineups.length - 1 === 1 ? '' : 's'} on file.</p>
      )}
    </>
  )
}

function Board({ section, team }) {
  const { data: entries, error } = useLoad(
    `${section.endpoint}?team=${team}${section.roundType ? `&round_type=${section.roundType}` : ''}`)
  if (error) return <p style={styles.error}>{error}</p>
  if (!entries) return <p>Loading…</p>
  if (entries.length === 0) return <p style={styles.muted}>No players assigned to this team yet.</p>

  return entries.map((e) => {
    const value = section.hasTiers ? e.level_points : e.scoring_avg_to_par
    return (
      <div key={e.player_id} style={{ ...styles.row, ...tierRowStyle(e.tier) }}>
        <div style={{ ...styles.rankBadge, ...tierBadgeStyle(e.tier) }}>{e.rank}</div>
        <div style={styles.nameCol}>
          <div style={styles.name}>{e.full_name}</div>
          {e.tier && <div style={styles.tierLabel}>{e.tier}{e.tests_done ? ` · ${e.tests_done} ${e.tests_done === 1 ? 'test' : 'tests'}` : ''}</div>}
        </div>
        <div style={styles.avgCol}>
          {value == null ? '—' : section.hasTiers ? value : formatToPar(value)}
        </div>
      </div>
    )
  })
}

function LineupPreview({ lineupId }) {
  const { data: detail, error } = useLoad(`/lineups/${lineupId}`)

  if (error) return <p style={styles.error}>{error}</p>
  if (!detail) return <p>Loading…</p>

  return (
    <div>
      <h3 style={styles.sectionTitle}>{detail.name}</h3>
      {detail.course_name && (
        <p style={styles.objective}>{detail.course_name}{detail.course_par ? ` · Par ${detail.course_par}` : ''}</p>
      )}
      {detail.entries.length === 0 && <p style={styles.muted}>No players yet. Signed qualifier cards fill the lineup.</p>}
      <LineupBoard entries={detail.entries} cutLine={detail.cut_line} />
      <QualifierResults lineup={detail} />
    </div>
  )
}

function tierRowStyle(tier) {
  if (tier === 'Starting Lineup' || tier === 'In') return { background: tone('row-strong', '#e8f0f7') }
  if (tier && tier !== 'Qualifier') return { opacity: 0.8 }
  return {}
}

function tierBadgeStyle(tier) {
  if (tier === 'Starting Lineup' || tier === 'In') return { background: colors.primary }
  if (tier === 'Qualifier') return { background: colors.gray, color: colors.primaryDark }
  if (tier) return { background: '#999' }
  return { background: colors.primary }
}

function formatToPar(n) {
  if (n === 0) return 'E'
  return n > 0 ? `+${n}` : `${n}`
}

const styles = {
  page: shared.page,
  sectionTitle: shared.sectionTitle,
  objective: shared.lead,
  muted: shared.muted,
  manageBtn: shared.secondary,
  row: { ...shared.row, display: 'flex', alignItems: 'center', gap: '0.9rem' },
  rankBadge: {
    flexShrink: 0,
    width: '2rem',
    height: '2rem',
    borderRadius: '50%',
    color: 'white',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontWeight: 'bold',
  },
  nameCol: { flex: 1 },
  name: shared.rowTitle,
  tierLabel: shared.rowSub,
  avgCol: shared.score,
  linkBtn: shared.back,
  error: shared.error,
}
