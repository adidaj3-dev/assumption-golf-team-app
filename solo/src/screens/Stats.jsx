import { useState } from 'react'
import { formatToPar, playerStats } from '../golf.js'
import { formatIndex } from '../handicap.js'
import { useStore } from '../store.js'
import { Choices, Page, plural, shortDate, Stats as Numbers } from '../ui.jsx'
import { Analysis } from './Handicap.jsx'

const percent = (n) => (n == null ? null : `${n}%`)

export default function Stats() {
  const { rounds, trackers, role, index } = useStore()
  const [type, setType] = useState('all')
  const chosen = type === 'all' ? rounds : rounds.filter((r) => (r.type || 'casual') === type)
  const stats = playerStats(chosen)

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
      <Choices label="Which rounds" value={type} onChange={setType} options={[['all', 'All'], ['casual', 'Casual'], ['tournament', 'Tournament'], ['match', 'Match']]} />
      {!stats.rounds ? <p>No finished {type} rounds yet.</p> : (
        <>
          <p className="muted">From {plural(stats.rounds, 'finished round')}.</p>
          {[['18-hole rounds', stats.eighteen], ['9-hole rounds', stats.nine]].map(([title, s]) => s && (
            <section key={title}>
              <h2>{title}</h2>
              <table className="list">
                <thead><tr><th scope="col">{plural(s.rounds, 'round')}</th><th scope="col">Gross</th><th scope="col">Net</th></tr></thead>
                <tbody>
                  <tr><th scope="row">Average</th><td>{s.average}</td><td>{s.net?.average ?? '–'}</td></tr>
                  <tr><th scope="row">Average to par</th><td>{formatToPar(s.averageToPar)}</td><td>{formatToPar(s.net?.averageToPar)}</td></tr>
                  <tr><th scope="row">Best</th><td>{s.best}</td><td>{s.net?.best ?? '–'}</td></tr>
                </tbody>
              </table>
              {s.net && <p>Your handicap takes off {s.net.gap} strokes a round. {Math.abs(s.net.averageToPar) < 0.05 ? 'You are playing right to it.' : `After that you average ${Math.abs(s.net.averageToPar)} ${s.net.averageToPar > 0 ? 'over' : 'under'} par.`}</p>}
            </section>
          ))}
          {stats.trend.rounds.length >= 2 && (
            <LineChart
              title={`Last ${stats.trend.rounds.length} ${stats.trend.holes}-hole rounds, to par`} points={stats.trend.rounds} format={formatToPar} read={(p) => `${p.course}, ${shortDate(p.at)}`}
              lines={[['Gross', (p) => p.toPar], ...(stats.trend.rounds.some((p) => p.net != null) ? [['Net', (p) => p.netToPar]] : [])]}
            />
          )}

          <Analysis rounds={chosen} />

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

      <h2>Outdoor Handicap</h2>
      <Numbers items={[['Right now', formatIndex(index)]]} />
      <a className="secondary" href="#/handicap">Open Outdoor Handicap</a>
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

// One or two lines over the same rounds, oldest to newest. The tables on the
// page and the Rounds tab hold the same numbers.
export function LineChart({ title, points, lines, format, read, note = 'Lower is better.' }) {
  const [at, setAt] = useState(points.length - 1)
  const W = 340
  const H = 170
  const left = 38
  const values = lines.map(([, get]) => points.map(get))
  const known = values.flat().filter((v) => v != null)
  const step = Math.max(1, Math.ceil((Math.max(...known) - Math.min(...known)) / 3))
  const low = Math.floor(Math.min(...known) / step) * step
  const high = Math.max(low + step, Math.ceil(Math.max(...known) / step) * step)
  const x = (i) => left + 8 + (i * (W - left - 20)) / (points.length - 1)
  const y = (v) => 12 + ((high - v) * (H - 24)) / (high - low)
  const ticks = []
  for (let v = low; v <= high; v += step) ticks.push(v)
  const place = Math.min(at, points.length - 1)

  function find(e) {
    const box = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - box.left) * W) / box.width
    setAt(Math.min(points.length - 1, Math.max(0, Math.round(((px - left - 8) * (points.length - 1)) / (W - left - 20)))))
  }
  function onKey(e) {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    if (!move) return
    e.preventDefault()
    setAt(Math.min(points.length - 1, Math.max(0, place + move)))
  }
  const path = (list) => list.map((v, i) => (v == null ? '' : `${i && list[i - 1] != null ? 'L' : 'M'}${x(i)} ${y(v)}`)).join('')

  return (
    <section>
      <h2>{title}</h2>
      <p className="trend-read" aria-live="polite">
        {lines.map(([label], n) => <span key={label}>{lines.length > 1 && <i className={`key line-${n}`} />}<strong>{format(values[n][place])}</strong> {lines.length > 1 && label} </span>)}
        <small>{read(points[place])}</small>
      </p>
      <svg
        className="trend" viewBox={`0 0 ${W} ${H}`} role="img" tabIndex={0} onPointerMove={find} onPointerDown={find} onKeyDown={onKey}
        aria-label={`${title}: ${lines.map(([label], n) => `${label} from ${format(values[n][0])} to ${format(values[n].at(-1))}`).join(', ')}. Use the arrow keys to read each one.`}
      >
        {ticks.map((v) => (
          <g key={v}><path className="grid" d={`M${left} ${y(v)}H${W}`} /><text x={left - 8} y={y(v) + 4} textAnchor="end">{format(v)}</text></g>
        ))}
        <path className="cross" d={`M${x(place)} 6V${H - 6}`} />
        {values.map((list, n) => <path key={lines[n][0]} className={`line line-${n}`} d={path(list)} />)}
        {values.map((list, n) => list[place] != null && <circle key={lines[n][0]} className={`dot line-${n}`} cx={x(place)} cy={y(list[place])} r="5.5" />)}
      </svg>
      <p className="muted">{note}</p>
    </section>
  )
}
