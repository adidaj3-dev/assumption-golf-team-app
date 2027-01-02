import { useEffect, useState } from 'react'
import { api } from '../api.js'
import PlayerPicker from '../components/PlayerPicker.jsx'
import TestPage, { TestRow } from '../components/TestPage.jsx'
import TestRun from '../components/TestRun.jsx'
import { useTests } from '../components/useTests.js'
import { PROGRAM_LOGOS } from '../theme.js'
import '../program.css'

const TABS = [['sets', '4 Sets'], ['practice', 'Practice'], ['levels', 'Levels'], ['leaders', 'Leaders']]
const stampName = (stamp) => (stamp === 'team' ? 'Make the team' : 'Make the lineup')

// The Pre22ure Program: four sets of tests, the 22 levels, and where everyone stands.
export default function Program({ player, onTeam }) {
  const tests = useTests(player, onTeam)
  const { program, setProgram, players, who, pick, progress, error, reload, retry } = tests
  const [tab, setTab] = useState('sets')
  const [open, setOpen] = useState(null) // a test's slug
  const [running, setRunning] = useState(false)
  const [changing, setChanging] = useState(null) // a set's key

  useEffect(() => { window.scrollTo(0, 0) }, [open, running, changing])

  if (error) {
    return (
      <div className="program"><div className="card">
        <p className="error" role="alert">{error}</p>
        <button className="plain" onClick={retry}>Try again</button>
      </div></div>
    )
  }
  if (!program) return <div className="program"><div className="card">Loading…</div></div>

  const bySlug = Object.fromEntries(program.tests.map((t) => [t.slug, t]))
  const test = bySlug[open]
  const practice = tab === 'practice'

  if (test && running) {
    return (
      <div className="program">
        <TestRun
          branded test={test} who={progress} practice={practice} onBack={() => setRunning(false)}
          onSaved={reload} onDone={() => setRunning(false)}
        />
      </div>
    )
  }
  if (test) {
    return (
      <div className="program">
        <TestPage
          branded test={test} tests={tests} player={player} practice={practice}
          onBack={() => setOpen(null)} onStart={() => setRunning(true)}
        />
      </div>
    )
  }
  if (changing) {
    return (
      <div className="program">
        <ChangeSet
          set={program.sets.find((s) => s.key === changing)} program={program}
          onSaved={(d) => { setProgram(d); setChanging(null); reload() }} onCancel={() => setChanging(null)}
        />
      </div>
    )
  }

  const inSets = new Set(program.sets.flatMap((s) => s.tests))
  return (
    <div className="program">
      <header className="program-hero">
        <img src={PROGRAM_LOGOS.ball} alt="Assumption University Golf, Pre22ure: 22 roads to the top" width="900" height="997" />
        <div>
          <PlayerPicker players={players} value={who} onChange={pick} me={player.id} />
          <Now who={who} progress={progress} bySlug={bySlug} onOpen={(slug) => { setTab('levels'); setOpen(slug) }} />
        </div>
      </header>

      <div className="tabs">
        {TABS.map(([key, label]) => <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>)}
      </div>

      {tab === 'sets' && program.sets.map((s) => (
        <section className="card" key={s.key}>
          <div className="head">
            <h2>{s.name}</h2>
            {player.role === 'coach' && s.can_change && <button className="plain" onClick={() => setChanging(s.key)}>Change tests</button>}
          </div>
          <p><strong>{s.tag}</strong></p>
          {/* These describe the original tests, so they go once the coach swaps some. */}
          {String(s.tests) === String(s.original) && (
            <>
              <p className="soft">{s.why}</p>
              <p className="soft">{s.time}. You need: {s.needs.charAt(0).toLowerCase() + s.needs.slice(1)}.</p>
            </>
          )}
          <ul className="rows">
            {s.tests.map((slug) => <TestRow key={slug} test={bySlug[slug]} mine={progress?.tests[slug]} onOpen={() => setOpen(slug)} />)}
          </ul>
        </section>
      ))}

      {practice && (
        <>
          <p className="card note">Get ready for the real test here. Nothing is saved and nothing counts.</p>
          {program.skills.map((skill) => {
            const list = program.tests.filter((t) => t.skill === skill && inSets.has(t.slug))
            return list.length > 0 && (
              <section className="card" key={skill}>
                <h2>{skill}</h2>
                <ul className="rows">{list.map((t) => <TestRow key={t.slug} test={t} onOpen={() => setOpen(t.slug)} />)}</ul>
              </section>
            )
          })}
        </>
      )}

      {tab === 'levels' && (progress
        ? <Levels progress={progress} bySlug={bySlug} onOpen={setOpen} />
        : <p className="card">{who ? 'Loading…' : 'Choose a player above to see their levels.'}</p>)}
      {tab === 'leaders' && <Leaders start={progress?.team || 'men'} onPick={(id) => { pick(id); setTab('levels') }} />}
    </div>
  )
}

// The coach swaps the tests in a set.
function ChangeSet({ set, program, onSaved, onCancel }) {
  const [picked, setPicked] = useState(set.tests)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const toggle = (slug) => setPicked((p) => (p.includes(slug) ? p.filter((s) => s !== slug) : [...p, slug]))

  async function save(e) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    // Kept in the order of the skills, like the original.
    const tests = program.tests.map((t) => t.slug).filter((slug) => picked.includes(slug))
    try {
      onSaved(await api(`/program/sets/${set.key}`, { method: 'PUT', body: { tests: String(tests) === String(set.original) ? set.original : tests } }))
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save}>
      <div className="card">
        <button type="button" className="plain" onClick={onCancel}>← Back</button>
        <h2 className="after-back">{set.name}</h2>
        <p>Tick the tests you want in this set, up to 12. Scores already saved stay saved.</p>
        <button type="button" className="plain" onClick={() => setPicked(set.original)}>Use the original tests</button>
      </div>
      <TestChecks program={program} picked={picked} onToggle={toggle} />
      <div className="card actions">
        {error && <p className="error" role="alert">{error}</p>}
        <button className="go wide" disabled={saving || !picked.length || picked.length > 12}>
          {saving ? 'Saving…' : `Save ${picked.length} ${picked.length === 1 ? 'test' : 'tests'}`}
        </button>
      </div>
    </form>
  )
}

// Every test with a tick box, by skill. `numbered` shows the order they were picked in.
export function TestChecks({ program, picked, onToggle, numbered }) {
  return program.skills.map((skill) => (
    <fieldset className="card" key={skill}>
      <legend><h2>{skill}</h2></legend>
      {program.tests.filter((t) => t.skill === skill).map((t) => (
        <label className="check" key={t.slug}>
          <input type="checkbox" checked={picked.includes(t.slug)} onChange={() => onToggle(t.slug)} />
          {t.name}
          {numbered && picked.includes(t.slug) && <span className="num done">{picked.indexOf(t.slug) + 1}</span>}
        </label>
      ))}
    </fieldset>
  ))
}

function Now({ who, progress, bySlug, onOpen }) {
  if (!progress) return <p>{who ? 'Loading…' : 'See their points and levels, or score a test for them.'}</p>
  if (!progress.team) return <p>Levels are for players on the men's or women's team.</p>
  const { now } = progress
  if (!now) return <div className="now">All 22 levels done</div>
  const goal = now.stamp ? `${now.division}: ${stampName(now.stamp).toLowerCase()}` : 'Tour average'
  return (
    <>
      <div className="now">{now.number ? `Level ${now.number}: ${now.skill}` : `${now.division} playing test`}</div>
      <p>{goal}</p>
      <p>{progress.points.toLocaleString()} Pre22ure points, {progress.passed} of 22 levels</p>
      <button className="go" onClick={() => onOpen(now.test)}>Open {bySlug[now.test].name}</button>
    </>
  )
}

function Stamp({ on, children }) {
  return <span className={`stamp${on ? ' on' : ''}`}>{on ? '✓ ' : ''}{children}<span className="sr-only">{on ? ' earned' : ' not yet'}</span></span>
}

function Levels({ progress, bySlug, onOpen }) {
  const { divisions, tour, now, tests } = progress
  const circle = (number, done) => `num${now?.number === number ? ' now' : done ? ' done' : ''}`
  const note = (slug) => {
    const mine = tests[slug]
    if (!mine) return bySlug[slug].name
    const sofar = mine.recent_count < mine.tries_for_a_level ? `, ${mine.recent_count} of ${mine.tries_for_a_level} tries` : ''
    return `${bySlug[slug].name}: ${mine.level_points} points${sofar}`
  }
  return (
    <>
      {divisions.map((d) => (
        <section className="card" key={d.key}>
          <h2>{d.name}</h2>
          <p className="soft">{d.team_points} points makes the team. {d.lineup_points} makes the lineup.</p>
          <ul className="rows">
            {d.levels.map((lv) => (
              <li key={lv.number}>
                <button className="line" onClick={() => onOpen(lv.tests[0])}>
                  <span className={circle(lv.number, lv.team)}>{lv.number}</span>
                  <span className="main"><strong>{lv.skill}</strong><span className="soft">{note(lv.tests[0])}</span></span>
                  <span className="stamps"><Stamp on={lv.team}>Team</Stamp><Stamp on={lv.lineup}>Lineup</Stamp></span>
                </button>
              </li>
            ))}
            <li>
              <button className="line" onClick={() => onOpen(d.playing.test)}>
                <span className="main"><strong>Playing test</strong><span className="soft">Three rounds for the team, then twice in a row for the lineup</span></span>
                <span className="stamps"><Stamp on={d.playing.team}>Team</Stamp><Stamp on={d.playing.lineup}>Lineup</Stamp></span>
              </button>
            </li>
          </ul>
        </section>
      ))}
      <section className="card">
        <h2>The Tour</h2>
        <p className="soft">100 points is the Tour average. Levels 19 to 21 need it over 10 tries of both tests.</p>
        <ul className="rows">
          {tour.map((lv) => lv.tests.map((slug, i) => (
            <li key={slug}>
              <button className="line" onClick={() => onOpen(slug)}>
                <span className={i ? 'num' : circle(lv.number, lv.done)} style={i ? { visibility: 'hidden' } : undefined}>{lv.number}</span>
                <span className="main"><strong>{i ? bySlug[slug].name : lv.skill}</strong>{i === 0 && <span className="soft">{bySlug[slug].name}</span>}</span>
                {i === 0 && <span className="stamps"><Stamp on={lv.done}>Tour</Stamp></span>}
              </button>
            </li>
          )))}
        </ul>
      </section>
    </>
  )
}

function Leaders({ start, onPick }) {
  const [team, setTeam] = useState(start)
  const [by, setBy] = useState('points')
  const [board, setBoard] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    let active = true
    setBoard(null)
    setError(null)
    api(`/program/team?team=${team}`).then((d) => active && setBoard(d)).catch((err) => active && setError(err.message))
    return () => { active = false }
  }, [team])
  const other = by === 'points' ? 'passed' : 'points'
  const rows = board && [...board].sort((a, b) => b[by] - a[by] || b[other] - a[other])
  const place = (p) => rows.findIndex((r) => r[by] === p[by]) + 1 // ties share a place
  const level = (p) => (p.now ? (p.now.number ? `Working on Level ${p.now.number}` : `Working on the ${p.now.division} playing test`) : 'All 22 levels done')
  const pressed = (key, label, now, set) => <button key={key} aria-pressed={now === key} onClick={() => set(key)}>{label}</button>
  return (
    <section className="card">
      <h2>{team === 'men' ? "Men's" : "Women's"} leaderboard</h2>
      <div className="skills">{pressed('men', 'Men', team, setTeam)}{pressed('women', 'Women', team, setTeam)}</div>
      <div className="skills">{pressed('points', 'Pre22ure points', by, setBy)}{pressed('passed', 'Levels', by, setBy)}</div>
      <p className="soft">
        {by === 'points'
          ? 'Your level points on every test in the four sets, added up. Each test is your average, and tries you have not done yet count as 0.'
          : 'How many of the 22 levels each player has passed.'}
      </p>
      {error && <p className="error" role="alert">{error}</p>}
      {!board && !error && <p>Loading…</p>}
      {rows?.length === 0 && <p>No players on this team yet.</p>}
      <ol className="rows">
        {rows?.map((p) => (
          <li key={p.id}>
            <button className="line" onClick={() => onPick(p.id)}>
              <span className="place">{place(p)}</span>
              <span className="main">
                <strong>{p.full_name}</strong>
                <span className="soft">{by === 'points' ? `${p.passed} of 22 levels` : level(p)}</span>
              </span>
              <span className="pts">{p[by].toLocaleString()}<small>{by === 'points' ? 'points' : 'of 22'}</small></span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  )
}
