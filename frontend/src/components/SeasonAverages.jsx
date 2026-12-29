import { useEffect, useState } from 'react'
import { formatToPar } from '../scheduleApi.js'
import { shared } from '../ui.js'

const count = (n) => (n === 1 ? '1 round' : `${n} rounds`)

// One player's scoring average for each part of the year. Shows nothing for
// someone who isn't on a team, such as the coach.
export default function SeasonAverages({ api, playerId, style }) {
  const [data, setData] = useState(null)
  useEffect(() => {
    let active = true
    setData(null)
    api(`/players/${playerId}/season-averages`).then((d) => active && setData(d)).catch(() => {}) // the rest of the page still helps
    return () => { active = false }
  }, [api, playerId])
  if (!data) return null

  const { fall, winter, spring } = data
  const simStats = [
    winter.fairway_pct != null && `fairways ${winter.fairway_pct}%`,
    winter.green_pct != null && `greens ${winter.green_pct}%`,
  ].filter(Boolean).join(', ')
  return (
    <div style={style}>
      <h3 style={{ margin: '0 0 0.6rem' }}>By season</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '0.6rem' }}>
        <Tile label="Fall" value={fall.to_par} sub={count(fall.rounds)} />
        <Tile label="Off Season" value={winter.outdoor_to_par} sub={count(winter.rounds)} />
        <Tile label="Spring" value={spring.to_par} sub={count(spring.rounds)} />
      </div>
      <p style={{ ...shared.muted, margin: '0.7rem 0 0' }}>
        Average score to par. Fall and Spring count tournament rounds.
        {winter.rounds > 0 && ` Off Season is sim rounds as they'd score outdoors (${formatToPar(winter.sim_to_par)} on the sim).`}
        {spring.from_winter && ' Spring opens at the off season average, which counts as 3 rounds and fades as tournament scores come in.'}
        {simStats && ` Sim ${simStats}.`}
      </p>
    </div>
  )
}

function Tile({ label, value, sub }) {
  return (
    <div style={shared.stat}>
      <div style={shared.statLabel}>{label}</div>
      <div style={{ ...shared.statValue, fontSize: '1.5rem', margin: '0.2rem 0' }}>{formatToPar(value)}</div>
      <div style={shared.statLabel}>{sub}</div>
    </div>
  )
}
