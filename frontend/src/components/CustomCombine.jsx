import { useEffect, useState } from 'react'
import PlayerPicker from './PlayerPicker.jsx'
import { formatScore } from './TestPage.jsx'
import TestRun from './TestRun.jsx'

const KEY = 'custom-combine' // the last list picked on this phone
function lastList() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY))
    return Array.isArray(saved) ? saved : []
  } catch {
    return []
  }
}

// Pick tests and run them back to back. Each one saves as a normal score.
export default function CustomCombine({ tests, player, running, setRunning }) {
  const { program, players, who, pick, progress, reload } = tests
  const bySlug = Object.fromEntries(program.tests.map((t) => [t.slug, t]))
  const [picked, setPicked] = useState(() => lastList().filter((slug) => bySlug[slug]))
  const [at, setAt] = useState(0)
  const [results, setResults] = useState({}) // by slug
  const [finished, setFinished] = useState(false)
  useEffect(() => { window.scrollTo(0, 0) }, [at, finished])

  const toggle = (slug) => setPicked((p) => (p.includes(slug) ? p.filter((s) => s !== slug) : [...p, slug]))

  function start() {
    try { localStorage.setItem(KEY, JSON.stringify(picked)) } catch { /* only means it isn't remembered */ }
    setAt(0)
    setResults({})
    setRunning(true)
  }
  function finish() {
    setRunning(false)
    setFinished(true)
  }

  if (running) {
    const slug = picked[at]
    const last = at === picked.length - 1
    const next = () => (last ? finish() : setAt(at + 1))
    return (
      <>
        <TestRun
          key={slug} test={bySlug[slug]} who={progress} step={`Test ${at + 1} of ${picked.length}`}
          backLabel="Stop here" doneLabel={last ? 'See all my scores' : `Next: ${bySlug[picked[at + 1]].name}`}
          onBack={finish} onDone={next}
          onSaved={(r) => { setResults((all) => ({ ...all, [slug]: r })); reload() }}
        />
        {!results[slug] && <button className="card plain skip" onClick={next}>Skip this test</button>}
      </>
    )
  }

  if (finished) {
    const points = picked.map((slug) => results[slug]?.level_points).filter((p) => p != null)
    return (
      <section className="card">
        <h2>Your custom combine</h2>
        <p>{progress?.full_name}{points.length > 0 && `: ${Math.floor(points.reduce((a, b) => a + b, 0) / points.length)} level points on average`}</p>
        <ul className="rows">
          {picked.map((slug) => {
            const r = results[slug]
            return (
              <li key={slug} className="line">
                <span className="main">
                  <strong>{bySlug[slug].name}</strong>
                  <span className="soft">{r ? `${formatScore(bySlug[slug], r.score)} ${bySlug[slug].unit}${r.level ? ` · ${r.level}` : ''}` : 'Not done'}</span>
                </span>
                {r?.level_points != null && <span className="pts">{r.level_points}<small>points</small></span>}
              </li>
            )
          })}
        </ul>
        <button className="go wide" onClick={() => setFinished(false)}>Done</button>
      </section>
    )
  }

  return (
    <>
      <section className="card">
        <h2>Custom combine</h2>
        <p>Tick the tests you want, in the order you want them. They run back to back, and each score is saved.</p>
        <PlayerPicker label="Scoring for" players={players} value={who} onChange={pick} me={player.id} />
        {picked.length > 0 && <button className="plain" style={{ marginTop: '0.75rem' }} onClick={() => setPicked([])}>Clear my list</button>}
      </section>
      <TestChecks program={program} picked={picked} onToggle={toggle} />
      <div className="card actions">
        <button className="go wide" onClick={start} disabled={!picked.length || !progress}>
          {!picked.length ? 'Tick at least one test' : !who ? 'Choose a player first' : `Start ${picked.length} ${picked.length === 1 ? 'test' : 'tests'}`}
        </button>
      </div>
    </>
  )
}

// Every test with a tick box, by skill. The number is the order they were picked in.
function TestChecks({ program, picked, onToggle }) {
  return program.skills.map((skill) => (
    <fieldset className="card" key={skill}>
      <legend><h2>{skill}</h2></legend>
      {program.tests.filter((t) => t.skill === skill).map((t) => (
        <label className="check" key={t.slug}>
          <input type="checkbox" checked={picked.includes(t.slug)} onChange={() => onToggle(t.slug)} />
          {t.name}
          {picked.includes(t.slug) && <span className="num done">{picked.indexOf(t.slug) + 1}</span>}
        </label>
      ))}
    </fieldset>
  ))
}
