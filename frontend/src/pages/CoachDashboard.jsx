import { colors } from '../theme.js'
import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient.js'
import Scorecard from './Scorecard.jsx'
import { shared } from '../ui.js'

const API_BASE = import.meta.env.VITE_API_BASE

async function authedFetch(path, options = {}) {
  const { data: sessionData } = await supabase.auth.getSession()
  const token = sessionData.session?.access_token
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  })
  if (!res.ok) throw new Error(await res.text())
  const text = await res.text()
  return text ? JSON.parse(text) : null
}

const CUT_LINE = 5

export default function CoachDashboard({ onTeam }) {
  const [view, setView] = useState('players') // players, live, rounds, scorecard, combines
  const [players, setPlayers] = useState(null)
  const [live, setLive] = useState(null)
  const [selectedPlayer, setSelectedPlayer] = useState(null)
  const [playerRounds, setPlayerRounds] = useState(null)
  const [combines, setCombines] = useState(null)
  const [selectedRoundId, setSelectedRoundId] = useState(null)
  const [returnView, setReturnView] = useState('players')
  const [team, setTeam] = useState(null) // of the player on screen
  const mixed = view === 'players' || view === 'live'
  useEffect(() => { onTeam?.((!mixed && team) || 'all') }, [mixed, team, onTeam])
  const [error, setError] = useState(null)

  useEffect(() => {
    authedFetch('/coach/team-stats').then(setPlayers).catch((err) => setError(err.message))
  }, [])

  function openLive() {
    setError(null)
    setView('live')
    authedFetch('/coach/live-rounds').then(setLive).catch((err) => setError(err.message))
  }

  useEffect(() => {
    if (view !== 'live') return
    const interval = setInterval(() => {
      authedFetch('/coach/live-rounds').then(setLive).catch(() => {})
    }, 10000)
    return () => clearInterval(interval)
  }, [view])

  function openPlayer(p) {
    setSelectedPlayer({ id: p.player_id, full_name: p.full_name })
    if (p.team) setTeam(p.team)
    setPlayerRounds(null)
    setError(null)
    setView('rounds')
    loadRounds(p.player_id)
  }

  function loadRounds(playerId) {
    authedFetch(`/players/${playerId}/rounds`)
      .then(setPlayerRounds)
      .catch((err) => setError(err.message))
  }

  function openRound(roundId, from, playerTeam) {
    if (playerTeam) setTeam(playerTeam)
    setSelectedRoundId(roundId)
    setReturnView(from)
    setView('scorecard')
  }

  function openCombines(p) {
    setSelectedPlayer(p)
    setCombines(null)
    setError(null)
    setView('combines')
    authedFetch(`/players/${p.id}/combines`)
      .then(setCombines)
      .catch((err) => setError(err.message))
  }

  async function deleteCombineSession(sessionId) {
    if (!window.confirm('Delete this combine session permanently?')) return
    try {
      await authedFetch(`/combines/sessions/${sessionId}`, { method: 'DELETE' })
      setCombines((prev) => prev.filter((c) => c.id !== sessionId))
    } catch (err) {
      setError(err.message)
    }
  }

  if (error) {
    return (
      <div style={styles.page}>
        <p style={styles.error}>{error}</p>
        <button style={styles.linkBtn} onClick={() => { setError(null); setView('players') }}>← Back to team</button>
      </div>
    )
  }

  if (view === 'scorecard') {
    return (
      <Scorecard
        roundId={selectedRoundId}
        editable
        onBack={() => setView(returnView)}
        onSaved={returnView === 'rounds' ? () => loadRounds(selectedPlayer.id) : undefined}
        onDeleted={() => {
          setView(returnView)
          if (returnView === 'live') openLive()
          else if (selectedPlayer) openPlayer({ player_id: selectedPlayer.id, full_name: selectedPlayer.full_name })
        }}
      />
    )
  }

  if (view === 'combines') {
    return (
      <div style={styles.page}>
        <button style={styles.linkBtn} onClick={() => setView('players')}>← Back to team</button>
        <h2>{selectedPlayer.full_name}'s Combine Sessions</h2>
        <p style={styles.subtitle}>Tap "Delete" to remove a bad, duplicate, or test entry.</p>

        {!combines ? (
          <p>Loading…</p>
        ) : combines.length === 0 ? (
          <p>No combine sessions logged yet.</p>
        ) : (
          combines.map((c) => (
            <div key={c.id} style={styles.roundRow}>
              <div>
                <div style={styles.roundCourse}>{c.combine_type.replace(/_/g, ' ')}</div>
                <div style={styles.roundDate}>
                  {c.completed_at ? new Date(c.completed_at).toLocaleDateString() : ''} · {c.total_points} pts
                </div>
              </div>
              <button style={styles.deleteBtn} onClick={() => deleteCombineSession(c.id)}>Delete</button>
            </div>
          ))
        )}
      </div>
    )
  }

  if (view === 'rounds') {
    const isTeam = (r) => r.round_type === 'team'
    const groups = playerRounds ? [
      { key: 'completeTeam', title: 'Complete Team Rounds', rounds: playerRounds.filter((r) => isTeam(r) && r.completed) },
      { key: 'completeIndividual', title: 'Complete Individual Rounds', rounds: playerRounds.filter((r) => !isTeam(r) && r.completed) },
      { key: 'incompleteTeam', title: 'Incomplete Team Rounds', rounds: playerRounds.filter((r) => isTeam(r) && !r.completed) },
      { key: 'incompleteIndividual', title: 'Incomplete Individual Rounds', rounds: playerRounds.filter((r) => !isTeam(r) && !r.completed) },
    ] : []

    return (
      <div style={styles.page}>
        <button style={styles.linkBtn} onClick={() => setView('players')}>← Back to team</button>
        <div style={styles.headerRow}>
          <h2 style={{ margin: 0 }}>{selectedPlayer.full_name}'s Rounds</h2>
          <button style={styles.secondaryBtn} onClick={() => openCombines(selectedPlayer)}>View Combines</button>
        </div>

        {!playerRounds ? (
          <p>Loading…</p>
        ) : playerRounds.length === 0 ? (
          <p>No rounds yet.</p>
        ) : (
          groups.map((g) => (
            <div key={g.key}>
              <h3 style={styles.sectionTitle}>{g.title} ({g.rounds.length})</h3>
              {g.rounds.length === 0 ? (
                <p style={styles.muted}>None yet.</p>
              ) : (
                g.rounds.map((r) => (
                  <button key={r.id} style={styles.roundRow} onClick={() => openRound(r.id, 'rounds')}>
                    <div>
                      <div style={styles.roundCourse}>{r.course_name}</div>
                      <div style={styles.roundDate}>
                        {new Date(r.started_at).toLocaleDateString()} · {r.is_summary ? 'quick entry' : `${r.holes_played} holes`} {r.completed ? '' : '(in progress)'}
                      </div>
                    </div>
                    <div style={styles.roundScore}>{formatToPar(r.score_to_par)}</div>
                  </button>
                ))
              )}
            </div>
          ))
        )}
      </div>
    )
  }

  if (view === 'live') {
    return (
      <div style={styles.page}>
        <button style={styles.linkBtn} onClick={() => setView('players')}>← Back to team</button>
        <h2>Live Rounds</h2>
        <p style={styles.subtitle}>Updates every 10 seconds · tap a round to view, edit, or delete it</p>

        {!live ? (
          <p>Loading…</p>
        ) : live.length === 0 ? (
          <p>No one is currently on the course.</p>
        ) : (
          live.map((r) => (
            <button key={r.round_id} style={styles.roundRow} onClick={() => openRound(r.round_id, 'live', r.team)}>
              <div>
                <div style={styles.roundCourse}>{r.player_name}</div>
                <div style={styles.roundDate}>
                  {r.course_name} · {r.holes_played === 0 ? 'Not started' : `Thru ${r.holes_played}`}
                  {r.round_type === 'qualifier' && r.marker_name && ` · kept by ${r.marker_name}`}
                  {r.round_type === 'qualifier' && (r.marker_signed || r.player_signed) &&
                    ` · ${r.marker_signed && r.player_signed ? 'signed' : 'half signed'}`}
                </div>
              </div>
              <div style={styles.roundScore}>{formatToPar(r.score_to_par)}</div>
            </button>
          ))
        )}
      </div>
    )
  }

  // view === 'players'
  if (!players) return <div style={styles.page}><p>Loading…</p></div>

  const ranked = [...players].sort((a, b) => {
    if (!a.rounds_played && !b.rounds_played) return 0
    if (!a.rounds_played) return 1
    if (!b.rounds_played) return -1
    return a.scoring_avg_to_par - b.scoring_avg_to_par
  })

  return (
    <div style={styles.page}>
      <div style={styles.headerRow}>
        <h2 style={{ margin: 0 }}>Team Stats</h2>
        <button style={styles.liveBtn} onClick={openLive}>● Live Rounds</button>
      </div>
      <p style={styles.subtitle}>{players.length} player{players.length === 1 ? '' : 's'}, ranked by scoring average · tap a name for full history</p>

      {ranked.map((p, i) => {
        const rank = i + 1
        const showCutLine = rank === CUT_LINE + 1 && ranked.slice(0, i).some((x) => x.rounds_played)
        return (
          <div key={p.player_id}>
            {showCutLine && (
              <div style={styles.cutLine}>
                <span>CUT LINE</span>
              </div>
            )}
            <button
              style={{
                ...styles.playerCard,
                ...(rank > CUT_LINE && p.rounds_played ? styles.playerCardBelowCut : {}),
              }}
              onClick={() => openPlayer(p)}
            >
              <div style={styles.playerHeader}>
                <div style={{ ...styles.rankBadge, ...(rank <= CUT_LINE ? styles.rankBadgeTop : {}) }}>{rank}</div>
                <div style={styles.playerName}>{p.full_name}</div>
              </div>

              {!p.rounds_played ? (
                <p style={styles.noRounds}>No completed rounds yet</p>
              ) : (
                <>
                  <div style={styles.statsRow}>
                    <Stat label="Rounds" value={p.rounds_played} />
                    <Stat label="Average" value={formatToPar(p.scoring_avg_to_par)} />
                    <Stat label="Greens" value={p.gir_pct != null ? `${p.gir_pct}%` : '—'} />
                    <Stat label="Fairways" value={p.fairway_pct != null ? `${p.fairway_pct}%` : '—'} />
                    <Stat label="Putts" value={p.putts_per_round ?? '—'} />
                  </div>
                  {p.last_round && (
                    <div style={styles.lastRound}>
                      Last round: Front {formatToPar(p.last_round.front9_to_par)} / Back {formatToPar(p.last_round.back9_to_par)} / Total {formatToPar(p.last_round.total_to_par)}
                    </div>
                  )}
                </>
              )}
            </button>
          </div>
        )
      })}
    </div>
  )
}

function Stat({ label, value }) {
  return (
    <div style={styles.stat}>
      <div style={styles.statValue}>{value}</div>
      <div style={styles.statLabel}>{label}</div>
    </div>
  )
}

function formatToPar(n) {
  if (n == null) return '—'
  if (n === 0) return 'E'
  return n > 0 ? `+${n}` : `${n}`
}

const styles = {
  page: shared.page,
  headerRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' },
  liveBtn: shared.smallDanger,
  secondaryBtn: shared.small,
  deleteBtn: shared.smallDanger,
  subtitle: shared.lead,
  cutLine: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    margin: '0.5rem 0',
    color: '#b00020',
    fontSize: '0.75rem',
    fontWeight: 'bold',
    letterSpacing: '0.08em',
  },
  playerCard: shared.row,
  playerCardBelowCut: {
    opacity: 0.7,
  },
  playerHeader: { display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.5rem' },
  rankBadge: {
    width: '1.8rem',
    height: '1.8rem',
    borderRadius: '50%',
    background: '#b6bfc5',
    color: 'white',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontWeight: 'bold',
    fontSize: '0.9rem',
    flexShrink: 0,
  },
  rankBadgeTop: {
    background: colors.primary,
  },
  playerName: shared.rowTitle,
  noRounds: shared.muted,
  statsRow: { display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '0.25rem' },
  stat: { textAlign: 'center' },
  statValue: { ...shared.statValue, fontSize: '1.2rem' },
  statLabel: shared.statLabel,
  lastRound: { marginTop: '0.75rem', fontSize: '0.85rem', color: '#444', borderTop: '1px solid #ddd', paddingTop: '0.5rem' },
  roundRow: { ...shared.row, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' },
  roundCourse: shared.rowTitle,
  roundDate: shared.rowSub,
  roundScore: shared.score,
  sectionTitle: shared.sectionTitle,
  muted: shared.muted,
  linkBtn: shared.back,
  error: shared.error,
}
