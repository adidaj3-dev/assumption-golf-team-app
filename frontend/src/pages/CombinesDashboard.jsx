import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient.js'
import { colors } from '../theme.js'
import { shared } from '../ui.js'
import CombineTargets, { LevelLine } from '../components/CombineTargets.jsx'

const API_BASE = import.meta.env.VITE_API_BASE

async function authedFetch(path) {
  const { data: sessionData } = await supabase.auth.getSession()
  const token = sessionData.session?.access_token
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export default function CombinesDashboard({ onBack }) {
  const [view, setView] = useState('players') // 'players' or 'detail'
  const [players, setPlayers] = useState(null)
  const [selectedPlayer, setSelectedPlayer] = useState(null)
  const [summary, setSummary] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    authedFetch('/team/players').then(setPlayers).catch((err) => setError(err.message))
  }, [])

  function openPlayer(p) {
    setSelectedPlayer(p)
    setSummary(null)
    setError(null)
    setView('detail')
    authedFetch(`/players/${p.id}/combines/summary`)
      .then(setSummary)
      .catch((err) => setError(err.message))
  }

  if (error) {
    return (
      <div style={styles.page}>
        <p style={styles.error}>{error}</p>
        <button style={styles.linkBtn} onClick={() => { setError(null); setView('players') }}>← Back</button>
      </div>
    )
  }

  if (view === 'detail') {
    const byCategory = {}
    if (summary) {
      for (const c of summary) {
        byCategory[c.category] = byCategory[c.category] || []
        byCategory[c.category].push(c)
      }
    }

    return (
      <div style={styles.page}>
        <button style={styles.linkBtn} onClick={() => setView('players')}>← Back to team</button>
        <h2>{selectedPlayer.full_name} — Combines</h2>

        {!summary ? (
          <p>Loading…</p>
        ) : (
          Object.entries(byCategory).map(([cat, combines]) => (
            <div key={cat}>
              <h3 style={styles.sectionTitle}>{cat}</h3>
              {combines.map((c) => (
                <div key={c.slug} style={styles.combineCard}>
                  <div style={styles.combineHeader}>
                    <div style={styles.combineName}>{c.name}</div>
                    {c.attempts_count > 0 && (
                      <div style={styles.attempts}>{c.attempts_count} attempt{c.attempts_count === 1 ? '' : 's'}</div>
                    )}
                  </div>

                  {c.attempts_count === 0 ? (
                    <p style={styles.noAttempts}>Not attempted yet</p>
                  ) : (
                    <>
                      <div style={styles.scoreRow}>
                        <Stat label="Average" value={`${c.average} / ${c.max_points}`} />
                        <Stat label="Best" value={`${c.best} / ${c.max_points}`} />
                      </div>
                      <LevelLine result={c}>{triesNote(c)}</LevelLine>
                      {!c.standards && <div style={styles.benchmarkTier}>{benchmarkTierLabel(c.average, c.benchmarks)}</div>}
                    </>
                  )}

                  <div style={styles.targets}>
                    <CombineTargets combine={c} team={selectedPlayer.team} />
                  </div>
                </div>
              ))}
            </div>
          ))
        )}
      </div>
    )
  }

  // view === 'players'
  if (!players) return <div style={styles.page}><p>Loading…</p></div>

  return (
    <div style={styles.page}>
      {onBack && <button style={styles.linkBtn} onClick={onBack}>← Back to stats</button>}
      <h2>Combine Stats</h2>
      <p style={styles.subtitle}>Tap a player to see all their combine results next to D3, D2, D1 and Tour scores</p>

      {players.map((p) => (
        <button key={p.id} style={styles.playerCard} onClick={() => openPlayer(p)}>
          {p.full_name}
        </button>
      ))}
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

// A level needs a full set of tries; until then it is only a first look.
function triesNote({ recent_count: n, tries_for_a_level: needed }) {
  return n < needed
    ? `From ${n} of the ${needed} tries a level needs`
    : `Average of the last ${n} tries`
}

// Finds the highest benchmark tier whose range the average meets or exceeds
// (ranges are like "18-24" — meeting the low end of a tier counts).
function benchmarkTierLabel(average, benchmarks) {
  let best = null
  for (const b of benchmarks) {
    const low = parseFloat(b.range.split('-')[0])
    if (average >= low) best = b.level
  }
  return best ? `At or above ${best} level` : 'Below all benchmark levels'
}

const styles = {
  page: shared.page,
  subtitle: shared.lead,
  sectionTitle: shared.sectionTitle,
  playerCard: { ...shared.link, fontWeight: 700 },
  combineCard: shared.row,
  combineHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' },
  combineName: shared.rowTitle,
  attempts: { fontSize: '0.8rem', color: colors.textMuted },
  noAttempts: shared.muted,
  scoreRow: { display: 'flex', gap: '1.5rem', marginTop: '0.75rem' },
  stat: { textAlign: 'center' },
  statValue: { ...shared.statValue, fontSize: '1.3rem' },
  statLabel: shared.statLabel,
  benchmarkTier: { marginTop: '0.5rem', fontSize: '0.85rem', fontWeight: 600, color: colors.primary },
  targets: { marginTop: '0.6rem' },
  linkBtn: shared.back,
  error: shared.error,
}
