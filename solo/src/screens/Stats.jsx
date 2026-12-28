import { useState } from 'react'
import { formatToPar, handicap, playerStats } from '../golf.js'
import { useStore } from '../store.js'
import { Choices, Page, plural, shortDate, Stats as Numbers } from '../ui.jsx'

const percent = (n) => (n == null ? null : `${n}%`)

export default function Stats() {
  const { rounds, trackers, role } = useStore()
  const [type, setType] = useState('all')
  const chosen = type === 'all' ? rounds : rounds.filter((r) => (r.type || 'casual') === type)
  const stats = playerStats(chosen)
  const { index, rated } = handicap(rounds)

  if (!playerStats(rounds).rounds) {
    return (
      <Page title="Stats">
        <p>{role === 'coach' ? 'No finished rounds yet.' : 'Finish a round and your numbers show up here.'}</p>
        {role === 'player' && <a className="primary" href="#/start">Play a round</a>}
      </Page>
    )
  }

  return (
    <Page title="Stats">
      <Choices label="Which rounds" value={type} onChange={setType} options={[['all', 'All rounds'], ['casual', 'Casual'], ['tournament', 'Tournament']]} />
      {!stats.rounds ? <p>No finished {type} rounds yet.</p> : (
        <>
          <p className="muted">From {plural(stats.rounds, 'finished round')}.</p>
          {[['18-hole rounds', stats.eighteen], ['9-hole rounds', stats.nine]].map(([title, s]) => s && (
            <section key={title}>
              <h2>{title}</h2>
              <Numbers items={[['Average', s.average], ['Avg to par', formatToPar(s.averageToPar)], ['Best', s.best]]} />
            </section>
          ))}
          {stats.trend.rounds.length >= 2 && <Trend {...stats.trend} />}

          <h2>Every hole</h2>
          <Numbers
            items={[
              ['Fairways', percent(stats.fairwaysPct)],
              ['Greens', percent(stats.greensPct)],
              ['Putts per 18', stats.puttsPer18],
              ['3-putts per 18', stats.threePutts],
              ['Scrambling', percent(stats.scrambling?.pct)],
              ...stats.byPar.map((p) => [`Par ${p.par} average`, p.average]),
              ...(stats.eighteen ? [['Front 9 to par', formatToPar(stats.front)], ['Back 9 to par', formatToPar(stats.back)]] : []),
              ...(stats.sand ? [['Sand saves', percent(stats.sand.pct)]] : []),
              ...(stats.penalties != null ? [['Penalties per 18', stats.penalties]] : []),
            ]}
          />
          <p className="muted">Scrambling is how often you still make par after missing the green. Holes where you skipped something are left out of that number.</p>

          <h2>Your scores</h2>
          <Bars rows={stats.mix.map(([label, count]) => [label, Math.round((100 * count) / stats.holes), count])} />

          {stats.direction && <><h2>Off the tee</h2><Bars rows={stats.direction} /></>}
          {stats.clubs.length > 0 && (
            <><h2>Fairways by club</h2><Bars rows={stats.clubs.map((c) => [c.club, c.pct, plural(c.of, 'hole')])} /></>
          )}
          {stats.firstPutts.length > 0 && (
            <>
              <h2>First putts</h2>
              <table className="list">
                <thead><tr><th scope="col">Feet</th><th scope="col">Made</th><th scope="col">3-putt</th><th scope="col">Putts</th></tr></thead>
                <tbody>{stats.firstPutts.map((p) => <tr key={p.length}><th scope="row">{p.length}</th><td>{p.made}%</td><td>{p.three}%</td><td>{p.of}</td></tr>)}</tbody>
              </table>
            </>
          )}
        </>
      )}

      <h2>Handicap estimate</h2>
      {index != null
        ? <><Numbers items={[['Estimate', index]]} /><p className="muted">From {plural(rated, 'rated round')}. It follows the World Handicap System's method, but it is not official.</p></>
        : <p>Needs three full 18-hole rounds on courses with a rating and slope. You have {rated}.</p>}
      {role === 'player' && !Object.values(trackers).some(Boolean) && <p><a href="#/settings">Turn on extra stats</a>, like putt length, tee club and penalties.</p>}
    </Page>
  )
}

function Bars({ rows }) {
  return (
    <table className="bars">
      <tbody>
        {rows.map(([label, value, note]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td className="bar"><span style={{ width: `${value}%` }} /></td>
            <td>{value}%</td>
            {note != null && <td className="muted">{note}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

// Score to par, oldest to newest. The Rounds tab lists the same numbers.
function Trend({ holes, rounds }) {
  const [at, setAt] = useState(rounds.length - 1)
  const W = 340
  const H = 170
  const left = 34
  const values = rounds.map((r) => r.toPar)
  const step = Math.max(1, Math.ceil((Math.max(...values) - Math.min(...values)) / 3))
  const low = Math.floor(Math.min(...values) / step) * step
  const high = Math.max(low + step, Math.ceil(Math.max(...values) / step) * step)
  const x = (i) => left + 8 + (i * (W - left - 20)) / (rounds.length - 1)
  const y = (v) => 12 + ((high - v) * (H - 24)) / (high - low)
  const ticks = []
  for (let v = low; v <= high; v += step) ticks.push(v)
  const shown = rounds[Math.min(at, rounds.length - 1)]
  const place = Math.min(at, rounds.length - 1)

  function find(e) {
    const box = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - box.left) * W) / box.width
    setAt(Math.min(rounds.length - 1, Math.max(0, Math.round(((px - left - 8) * (rounds.length - 1)) / (W - left - 20)))))
  }
  function onKey(e) {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    if (!move) return
    e.preventDefault()
    setAt(Math.min(rounds.length - 1, Math.max(0, place + move)))
  }

  return (
    <section>
      <h2>Last {rounds.length} {holes}-hole rounds</h2>
      <p className="trend-read" aria-live="polite"><strong>{formatToPar(shown.toPar)}</strong> {shown.strokes} at {shown.course}, {shortDate(shown.at)}</p>
      <svg
        className="trend" viewBox={`0 0 ${W} ${H}`} role="img" tabIndex={0} onPointerMove={find} onPointerDown={find} onKeyDown={onKey}
        aria-label={`Score to par over ${rounds.length} rounds, from ${formatToPar(values[0])} to ${formatToPar(values.at(-1))}. Use the arrow keys to read each one.`}
      >
        {ticks.map((v) => (
          <g key={v}><path className="grid" d={`M${left} ${y(v)}H${W}`} /><text x={left - 8} y={y(v) + 4} textAnchor="end">{formatToPar(v)}</text></g>
        ))}
        <path className="cross" d={`M${x(place)} 6V${H - 6}`} />
        <path className="line" d={`M${values.map((v, i) => `${x(i)} ${y(v)}`).join('L')}`} />
        <circle className="dot" cx={x(place)} cy={y(shown.toPar)} r="5.5" />
      </svg>
      <p className="muted">Lower is better.</p>
    </section>
  )
}
