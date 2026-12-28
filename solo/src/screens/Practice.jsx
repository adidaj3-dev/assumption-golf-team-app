import { useState } from 'react'
import COMBINES from '../combines.json'
import DRILLS from '../drills.json'
import { combinePoints, combineShots, combineUnit } from '../golf.js'
import { newId, put, remove, useStore } from '../store.js'
import { Choices, Page, Row, shortDate, Tabs } from '../ui.jsx'

const CATEGORIES = [
  ['putting', 'Putting'], ['short_game', 'Short game'], ['wedges', 'Wedges'], ['irons', 'Irons'], ['driving', 'Driving'],
  ['course_management', 'Course management'], ['mental_game', 'Mental game'], ['fitness', 'Fitness'],
  ['simulator', 'Simulator'], ['scoring_games', 'Scoring games'],
]
const CATEGORY = Object.fromEntries(CATEGORIES)
const newest = (list) => [...list].sort((a, b) => b.at.localeCompare(a.at))
const scrollTop = () => window.scrollTo(0, 0)

export function Practice({ tab }) {
  const drills = tab === 'drills'
  return (
    <Page title="Practice">
      <Tabs items={[['/practice', 'Scored tests'], ['/practice/drills', 'Drills']]} current={drills ? '/practice/drills' : '/practice'} />
      {drills ? <DrillList /> : <CombineList />}
    </Page>
  )
}

function CombineList() {
  const { combines } = useStore()
  return [...new Set(COMBINES.map((c) => c.category))].map((category) => (
    <section key={category}>
      <h2>{category}</h2>
      {COMBINES.filter((c) => c.category === category).map((c) => {
        const points = combines.filter((x) => x.slug === c.slug).map((x) => x.points)
        return <Row key={c.slug} href={`/combine/${c.slug}`} title={c.name} sub={c.objective} end={points.length ? `Best ${Math.max(...points)}` : null} />
      })}
    </section>
  ))
}

export function Combine({ slug }) {
  const combine = COMBINES.find((c) => c.slug === slug)
  const { combines, role } = useStore()
  const history = newest(combines.filter((c) => c.slug === slug))
  const [results, setResults] = useState(null) // null until started
  const [saved, setSaved] = useState(null)
  if (!combine) return <Page title="Test not found" back="/practice" />

  const unit = combineUnit(combine)
  const shots = combineShots(combine)

  if (results) {
    const left = results.filter((r) => r === null).length
    return (
      <Page
        title={combine.name}
        action={<button className="small" onClick={() => { if (left === shots.length || window.confirm('Stop this test? The shots you entered are not saved.')) { setResults(null); scrollTop() } }}>Stop</button>}
      >
        <p>{combine.instructions}</p>
        {shots.map((shot, i) => (
          <div className="shot" key={shot}>
            <h2>{shot}</h2>
            <Choices
              label={shot} value={results[i]} options={combine.results.map((r) => [r.code, r.label])}
              onChange={(code) => setResults(results.map((r, n) => (n === i ? code : r)))}
            />
          </div>
        ))}
        <div className="sticky">
          <span><strong>{combinePoints(combine, results)}</strong> {unit}</span>
          <button
            className="primary" disabled={left > 0}
            onClick={() => {
              const points = combinePoints(combine, results)
              put('combines', { id: newId(), slug, points, at: new Date().toISOString() })
              setSaved(points)
              setResults(null)
              scrollTop()
            }}
          >{left ? `${left} left` : 'Save result'}</button>
        </div>
      </Page>
    )
  }

  return (
    <Page title={combine.name} back="/practice">
      {saved != null && <p className="result" role="status"><strong>{saved}</strong> of {combine.max_points} {unit}</p>}
      <p>{combine.objective} {combine.instructions}</p>
      <h2>Scoring</h2>
      {unit === 'completed'
        ? <p>A distance counts only when you make every putt from it.</p>
        : <table className="list"><tbody>{combine.results.map((r) => <tr key={r.code}><th scope="row">{r.label}</th><td>{r.points}</td></tr>)}</tbody></table>}
      {combine.benchmarks.length > 0 && (
        <>
          <h2>How good players score</h2>
          <table className="list"><tbody>{combine.benchmarks.map((b) => <tr key={b.level}><th scope="row">{{ D1: 'College, Division I', D2: 'College, Division II', PGA: 'PGA Tour' }[b.level] || b.level}</th><td>{b.range}</td></tr>)}</tbody></table>
        </>
      )}
      {role === 'player' && <button className="primary" onClick={() => { setSaved(null); setResults(shots.map(() => null)); scrollTop() }}>Start</button>}
      <History list="combines" items={history.map((h) => ({ ...h, value: h.points }))} />
    </Page>
  )
}

function DrillList() {
  const { drillLogs } = useStore()
  const [category, setCategory] = useState('')
  const [search, setSearch] = useState('')
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const found = DRILLS.filter((d) => {
    const text = `${d.title} ${d.problem} ${d.goal} ${CATEGORY[d.category]}`.toLowerCase()
    return (!category || d.category === category) && words.every((w) => text.includes(w))
  })
  return (
    <>
      <p>Pick the drill that fixes your problem.</p>
      <div className="filters">
        <input type="search" aria-label="Search drills" placeholder="Try slice or 3-putt" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select aria-label="Part of the game" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">Whole game</option>
          {CATEGORIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      {found.length === 0 && <p>No drills match. Try a shorter word.</p>}
      {found.map((d) => (
        <Row key={d.id} href={`/drill/${d.id}`} title={d.title} sub={d.problem} end={drillLogs.some((l) => l.drillId === d.id) ? '✓' : null} />
      ))}
    </>
  )
}

function embedUrl(url) {
  const { searchParams } = new URL(url)
  const start = parseInt(searchParams.get('t') || '0', 10)
  return `https://www.youtube-nocookie.com/embed/${searchParams.get('v')}${start ? `?start=${start}` : ''}`
}

export function Drill({ id }) {
  const drill = DRILLS.find((d) => d.id === id)
  const { drillLogs, role } = useStore()
  const history = newest(drillLogs.filter((l) => l.drillId === id))
  const [value, setValue] = useState('')
  if (!drill) return <Page title="Drill not found" back="/practice/drills" />

  const number = Number(value.replace(',', '.'))
  const valid = value.trim() !== '' && Number.isFinite(number)
  const values = history.map((h) => h.value)

  return (
    <Page title={drill.title} back="/practice/drills">
      <p className="muted">{CATEGORY[drill.category]}{drill.duration_minutes ? `, about ${drill.duration_minutes} minutes` : ''}</p>
      <p><strong>Use it if:</strong> {drill.problem}</p>
      <p><strong>What it builds:</strong> {drill.goal}</p>
      <iframe
        className="video" src={embedUrl(drill.video_url)} title={`Video: ${drill.title}`} loading="lazy"
        referrerPolicy="strict-origin-when-cross-origin" allow="encrypted-media; picture-in-picture; fullscreen" allowFullScreen
      />
      <p><a href={drill.video_url} target="_blank" rel="noreferrer">Open the video in YouTube</a></p>
      <h2>Set up</h2>
      <p>{drill.setup}</p>
      <p><strong>You need:</strong> {drill.equipment}</p>
      <h2>Steps</h2>
      <ol>{drill.instructions.split('\n').map((step) => <li key={step}>{step}</li>)}</ol>
      {(drill.scoring || drill.targets) && <h2>Scoring</h2>}
      {drill.scoring && <p>{drill.scoring}</p>}
      {drill.targets && <p><strong>Target:</strong> {drill.targets}</p>}
      {drill.metric_label && role === 'player' && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!valid) return
            put('drillLogs', { id: newId(), drillId: id, value: number, at: new Date().toISOString() })
            setValue('')
          }}
        >
          <label>{drill.metric_label}
            <input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
          </label>
          <button className="primary" disabled={!valid}>Save result</button>
        </form>
      )}
      <History list="drillLogs" items={history} best={values.length ? (drill.higher_is_better ? Math.max(...values) : Math.min(...values)) : null} />
    </Page>
  )
}

function History({ list, items, best = Math.max(...items.map((i) => i.value)) }) {
  const { role } = useStore()
  if (!items.length) return null
  return (
    <>
      <h2>Your results</h2>
      <p>Best: <strong>{best}</strong></p>
      <table className="list">
        <tbody>
          {items.map((i) => (
            <tr key={i.id}>
              <th scope="row">{shortDate(i.at)}</th><td>{i.value}</td>
              {role === 'player' && <td><button className="text" aria-label={`Delete result from ${shortDate(i.at)}`} onClick={() => { if (window.confirm('Delete this result?')) remove(list, i.id) }}>Delete</button></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}
