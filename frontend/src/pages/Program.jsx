import { useEffect, useState } from 'react'
import { api } from '../api.js'
import CombineTargets from '../components/CombineTargets.jsx'
import ProgramScore from '../components/ProgramScore.jsx'
import { PROGRAM_LOGOS } from '../theme.js'
import './program.css'

const TABS = [['levels', 'Levels'], ['tests', 'Tests'], ['sets', 'Best Sets'], ['team', 'Team']]
const BASIS = {
  tour: 'The Tour score is published. The college scores are worked out from it.',
  calc: 'These are worked out from real Tour, scratch and 5-handicap results.',
  est: 'These are starting estimates, to adjust once the team has scores.',
  round: 'These come from real college team averages. The Tour and D3 scores are estimates.',
}
const stampName = (stamp) => (stamp === 'team' ? 'Make the team' : 'Make the lineup')

// The Pre22ure Program: 22 levels, the 61 tests behind them, and where each player stands.
export default function Program({ player, go, onTeam }) {
  const [program, setProgram] = useState(null)
  const [players, setPlayers] = useState([])
  const [who, setWho] = useState(player.id)
  const [progress, setProgress] = useState(null)
  const [tab, setTab] = useState('levels')
  const [skill, setSkill] = useState('Short putting')
  const [open, setOpen] = useState(null) // a test's slug
  const [scoring, setScoring] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    api('/program').then(setProgram).catch((err) => setError(err.message))
    api('/team/players').then(setPlayers).catch(() => {}) // without it, only your own levels
  }, [])

  const loadProgress = () => api(`/program/players/${who}`).then(setProgress).catch((err) => setError(err.message))
  useEffect(() => { setProgress(null); loadProgress() }, [who])
  useEffect(() => { if (progress?.team) onTeam?.(progress.team) }, [progress?.team, onTeam])
  useEffect(() => { window.scrollTo(0, 0) }, [open, scoring])

  if (error) {
    return (
      <div className="program"><div className="card">
        <p className="error" role="alert">{error}</p>
        <button className="plain" onClick={() => { setError(null); loadProgress() }}>Try again</button>
      </div></div>
    )
  }
  if (!program) return <div className="program"><div className="card">Loading…</div></div>

  const bySlug = Object.fromEntries(program.tests.map((t) => [t.slug, t]))
  const test = bySlug[open]
  const openTest = (slug) => { setOpen(slug); setScoring(false) }
  const row = (t) => <TestRow key={t.slug} test={t} mine={progress?.tests[t.slug]} onOpen={() => openTest(t.slug)} />

  if (test && scoring) {
    return (
      <div className="program">
        <ProgramScore
          test={test} who={progress} onBack={() => setScoring(false)}
          onSaved={loadProgress} onDone={() => setScoring(false)}
        />
      </div>
    )
  }
  if (test) {
    return (
      <div className="program">
        <Test
          test={test} progress={progress} isCoach={player.role === 'coach'} onBack={() => setOpen(null)} onChanged={loadProgress}
          onScore={() => (test.entry === 'combine' ? go('training', who === player.id ? { combine: test.slug } : {}) : setScoring(true))}
        />
      </div>
    )
  }

  return (
    <div className="program">
      <header className="program-hero">
        <img src={PROGRAM_LOGOS.ballOnNavy} alt="Assumption University Golf, Pre22ure: 22 roads to the top" width="800" height="863" />
        <div>
          {players.length > 1 && (
            <select className="who" aria-label="Player" value={who} onChange={(e) => setWho(e.target.value)}>
              {players.map((p) => <option key={p.id} value={p.id}>{p.full_name}{p.id === player.id ? ' (me)' : ''}</option>)}
            </select>
          )}
          <Now progress={progress} bySlug={bySlug} onOpen={openTest} />
        </div>
      </header>

      <div className="tabs">
        {TABS.map(([key, label]) => <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>)}
      </div>

      {tab === 'levels' && progress && <Levels progress={progress} bySlug={bySlug} onOpen={openTest} />}
      {tab === 'tests' && (
        <section className="card">
          <h2>All {program.tests.length} tests</h2>
          <div className="skills">
            {program.skills.map((s) => <button key={s} aria-pressed={skill === s} onClick={() => setSkill(s)}>{s}</button>)}
          </div>
          <ul className="rows">
            {program.tests.filter((t) => t.skill === skill).sort((a, b) => b.core - a.core || a.practice - b.practice).map(row)}
          </ul>
        </section>
      )}
      {tab === 'sets' && program.sets.map((s) => (
        <section className="card" key={s.key}>
          <h2>{s.name}</h2>
          <p><strong>{s.tag}</strong></p>
          <p className="soft">{s.why}</p>
          <p className="soft">{s.time}. You need: {s.needs.charAt(0).toLowerCase() + s.needs.slice(1)}.</p>
          <ul className="rows">{s.tests.map((name) => row(program.tests.find((t) => t.name === name)))}</ul>
        </section>
      ))}
      {tab === 'team' && <TeamBoard start={progress?.team || 'men'} onPick={(id) => { setWho(id); setTab('levels') }} />}
    </div>
  )
}

function Now({ progress, bySlug, onOpen }) {
  if (!progress) return <p>Loading…</p>
  if (!progress.team) return <p>Pick a player to see their levels.</p>
  const { now } = progress
  if (!now) return <div className="now">All 22 levels done</div>
  const goal = now.stamp ? `${now.division}: ${stampName(now.stamp).toLowerCase()}` : 'Tour average'
  return (
    <>
      <div className="now">{now.number ? `Level ${now.number}: ${now.skill}` : `${now.division} playing test`}</div>
      <p>{goal}</p>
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

function TestRow({ test, mine, onOpen }) {
  const kind = test.core ? 'Decides the level' : test.practice ? 'Practice game' : test.setup
  return (
    <li>
      <button className="line" onClick={onOpen}>
        <span className="main"><strong>{test.name}</strong><span className="soft">{kind}</span></span>
        {mine?.level_points != null && <span className="pts">{mine.level_points}<small>points</small></span>}
      </button>
    </li>
  )
}

export function formatScore(test, value) {
  return `${test.signed && value > 0 ? '+' : ''}${value}`
}

function Test({ test, progress, isCoach, onBack, onScore, onChanged }) {
  const [error, setError] = useState(null)
  const mine = progress?.tests[test.slug]
  const tries = test.skill === 'Playing tests' ? 'rounds' : 'tries'

  async function remove(result) {
    if (!window.confirm('Delete this score?')) return
    try {
      await api(result.combine ? `/combines/sessions/${result.id}` : `/program/results/${result.id}`, { method: 'DELETE' })
      onChanged()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <>
      <div className="card">
        <button className="plain" onClick={onBack}>← Back</button>
        <img className="strip" src={PROGRAM_LOGOS.word} alt="" width="900" height="389" />
        <h2>{test.name}</h2>
        <p className="soft">{test.skill}{test.core ? '. Decides the level.' : test.practice ? '. Practice game.' : ''}</p>
        <h3>Set up</h3>
        <p>{test.setup}</p>
        <h3>How to do it</h3>
        <ol>{test.steps.map((s) => <li key={s}>{s}</li>)}</ol>
        <h3>Score</h3>
        <p>{test.scoring}</p>
        <button className="go wide" onClick={onScore} disabled={!progress}>
          {test.entry === 'combine' ? 'Start this test' : `Log a score${progress ? ` for ${progress.full_name}` : ''}`}
        </button>
      </div>

      <div className="card">
        <h3>Average score for each level</h3>
        <CombineTargets combine={test} team={progress?.team} signed={test.signed} />
        <p className="soft">
          {test.lower_is_better && 'Lower is better. '}{test.tries > 1 && `A level is the average of ${test.tries} ${tries}. `}{BASIS[test.basis]}
        </p>
      </div>

      {mine && (
        <div className="card">
          <h3>{progress.full_name}</h3>
          <p>
            <strong>{mine.level_points != null && `${mine.level_points} level points · ${mine.level}`}</strong><br />
            <span className="soft">
              Average {formatScore(test, mine.average)} {test.unit}, best {formatScore(test, mine.best)}.
              {mine.recent_count < mine.tries_for_a_level && ` ${mine.recent_count} of the ${mine.tries_for_a_level} ${tries} a level needs.`}
            </span>
          </p>
          <ul className="rows">
            {mine.results.map((r) => (
              <li key={r.id} className="line">
                <span className="main">
                  <strong>{formatScore(test, r.score)}</strong>
                  <span className="soft">{new Date(r.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
                </span>
                {r.level_points != null && <span className="pts">{r.level_points}<small>points</small></span>}
                {isCoach && <button className="plain" onClick={() => remove(r)}>Delete</button>}
              </li>
            ))}
          </ul>
          {error && <p className="error" role="alert">{error}</p>}
        </div>
      )}

      <div className="card">
        <h3>Why use it</h3>
        <p>{test.note}</p>
        {test.published && <p className="soft">Published: {test.published}</p>}
        {test.sources.length > 0 && (
          <p className="soft">Source: {test.sources.map(([name, url], i) => <span key={url}>{i > 0 && ', '}<a href={url} target="_blank" rel="noreferrer">{name}</a></span>)}</p>
        )}
      </div>
    </>
  )
}

function TeamBoard({ start, onPick }) {
  const [team, setTeam] = useState(start)
  const [board, setBoard] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    let active = true
    setBoard(null)
    setError(null)
    api(`/program/team?team=${team}`).then((d) => active && setBoard(d)).catch((err) => active && setError(err.message))
    return () => { active = false }
  }, [team])
  return (
    <section className="card">
      <h2>Team levels</h2>
      <div className="skills">
        {[['men', 'Men'], ['women', 'Women']].map(([key, label]) => <button key={key} aria-pressed={team === key} onClick={() => setTeam(key)}>{label}</button>)}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!board && !error && <p>Loading…</p>}
      {board?.length === 0 && <p>No players on this team yet.</p>}
      <ul className="rows">
        {board?.map((p) => (
          <li key={p.id}>
            <button className="line" onClick={() => onPick(p.id)}>
              <span className="main">
                <strong>{p.full_name}</strong>
                <span className="soft">{p.now ? `Working on ${p.now.number ? `Level ${p.now.number}, ${p.now.skill.toLowerCase()}` : `the ${p.now.division} playing test`}` : 'All done'}</span>
              </span>
              <span className="pts">{p.passed}<small>of 22</small></span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
