import { useCallback, useEffect, useState } from 'react'
import { api } from '../api.js'
import AidPlanner from '../components/AidPlanner.jsx'
import CoachReports from '../components/CoachReports.jsx'
import CoachSettings from '../components/CoachSettings.jsx'
import { classShort, toPar } from '../components/coachUi.jsx'
import TeamBudget from '../components/TeamBudget.jsx'
import { Choice, TEAMS, ui } from '../components/scheduleUi.jsx'

const TABS = ['Team', 'Aid', 'Budget', 'Reports', 'Setup'].map((label) => ({ value: label.toLowerCase(), label }))

// Coach only: what the team's scores say, next year's lineup, aid and the
// budget. The numbers are worked out by the server and need no AI.
export default function AssistantCoach({ onTeam }) {
  const [tab, setTab] = useState('team')
  const [team, setTeam] = useState('men')
  const [error, setError] = useState(null)

  useEffect(() => { onTeam?.(team) }, [team, onTeam])

  // run(() => api(...)) gives back the answer, or shows why it failed.
  const run = useCallback(async (call) => {
    setError(null)
    try {
      return await call()
    } catch (err) {
      setError(err.message)
      window.scrollTo(0, 0)
      return null
    }
  }, [])

  return (
    <div style={ui.page}>
      <h2 style={ui.heading}>Assistant Coach</h2>
      <Choice label="Part of the assistant coach" options={TABS} value={tab} onChange={(t) => { setTab(t); setError(null) }} />
      {['team', 'aid'].includes(tab) && <Choice label="Team" options={TEAMS} value={team} onChange={setTeam} />}
      {error && <p style={ui.error} role="alert">{error}</p>}
      {tab === 'team' && <TeamNumbers key={team} team={team} run={run} />}
      {tab === 'aid' && <AidPlanner key={team} team={team} run={run} />}
      {tab === 'budget' && <TeamBudget run={run} />}
      {tab === 'reports' && <CoachReports run={run} />}
      {tab === 'setup' && <CoachSettings run={run} />}
    </div>
  )
}

function TeamNumbers({ team, run }) {
  const [data, setData] = useState(null)
  useEffect(() => { run(() => api(`/assistant/team/${team}`)).then(setData) }, [team, run])
  if (!data) return <p style={ui.muted}>Loading…</p>

  const played = data.players.filter((p) => p.rounds > 0)
  const waiting = data.players.filter((p) => p.rounds === 0)
  return (
    <>
      <h3 style={ui.sectionTitle}>What stands out</h3>
      <ul style={{ margin: 0, paddingLeft: '1.2rem', lineHeight: 1.5 }}>
        {data.headlines.map((line) => <li key={line} style={{ marginBottom: '0.4rem' }}>{line}</li>)}
      </ul>

      <h3 style={ui.sectionTitle}>Players, {data.year_name} tournaments</h3>
      {played.map((p) => <PlayerCard key={p.id} player={p} />)}
      {waiting.length > 0 && <p style={ui.muted}>No tournament rounds yet: {waiting.map((p) => p.name).join(', ')}.</p>}
      {played.length > 0 && (
        <p style={ui.muted}>
          Scores are to par. <strong>Counted</strong> is how often a round was one of the team's best four. <strong>Worth</strong> is
          how many strokes a round the team would lose without them.
        </p>
      )}

      {data.next_years.length > 0 && (
        <>
          <h3 style={ui.sectionTitle}>The years ahead, if nobody new joins</h3>
          {data.next_years.map((y) => (
            <div key={y.year} style={ui.card}>
              <div style={ui.cardTop}><span style={ui.cardName}>{y.year_name}</span><span style={ui.finish}>{toPar(y.team_score)} a round</span></div>
              {y.leaving.length > 0 && <div style={ui.cardMeta}>No longer here: {y.leaving.join(', ')}</div>}
              {y.open_spots > 0 && <div style={ui.cardMeta}>{y.open_spots} open {y.open_spots === 1 ? 'spot' : 'spots'} in the five</div>}
              {y.needed.length > 0 && (
                <div style={{ ...ui.cardMeta, fontWeight: 650 }}>
                  To save strokes: {y.needed.map((n) => `${n.saves} needs ${toPar(n.average)}`).join(' · ')}
                </div>
              )}
            </div>
          ))}
          <p style={ui.muted}>
            An open spot is filled with someone who scores like this year's fifth player. "1 needs" means what a newcomer has to
            average, on college courses, for the team to be 1 stroke a round better.
          </p>
        </>
      )}
    </>
  )
}

function PlayerCard({ player: p }) {
  const facts = [
    `${p.rounds} ${p.rounds === 1 ? 'round' : 'rounds'}`, `${toPar(p.best)} to ${toPar(p.worst)}`, `counted ${p.counted_pct}%`,
    p.worth != null && `worth ${p.worth}`,
  ]
  const skills = [p.gir_pct != null && `${p.gir_pct}% greens`, p.fairway_pct != null && `${p.fairway_pct}% fairways`, p.putts_per_round != null && `${p.putts_per_round} putts`]
  return (
    <div style={ui.card}>
      <div style={ui.cardTop}>
        <span style={ui.cardName}>{p.name} {p.class_year && <span style={{ ...ui.cardMeta, fontWeight: 500 }}>{classShort(p.class_year)}</span>}</span>
        <span style={ui.finish}>{toPar(p.average)}</span>
      </div>
      <div style={ui.cardMeta}>{facts.filter(Boolean).join(' · ')}</div>
      {skills.some(Boolean) && <div style={ui.cardMeta}>{skills.filter(Boolean).join(' · ')}</div>}
      {p.trend != null && (
        <div style={ui.cardMeta}>
          Last 4 rounds: {Math.abs(p.trend)} {p.trend <= 0 ? 'better' : 'worse'}{!p.trend_is_real && ', which could be luck'}
        </div>
      )}
    </div>
  )
}
