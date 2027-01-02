import { useEffect, useState } from 'react'
import { api } from '../api.js'
import PlayerPicker from '../components/PlayerPicker.jsx'
import TestDay from '../components/TestDay.jsx'
import TestPage, { TestRow } from '../components/TestPage.jsx'
import TestRun from '../components/TestRun.jsx'
import { useTests } from '../components/useTests.js'
import { PROGRAM_LOGOS } from '../theme.js'
import '../program.css'

const TABS = [['day', 'Test Day'], ['sets', '4 Sets'], ['practice', 'Practice'], ['levels', 'Levels'], ['leaders', 'Leaders']]
const stampName = (stamp) => (stamp === 'team' ? 'Make the team' : 'Make the lineup')

// The Pre22ure Program: test days, four sets of tests, the 22 levels, and where everyone stands.
export default function Program({ player, onTeam }) {
  const tests = useTests(player, onTeam)
  const { program, setProgram, players, who, pick, progress, error, reload, retry } = tests
  const [tab, setTab] = useState('day')
  const [open, setOpen] = useState(null) // a test's slug
  const [running, setRunning] = useState(false)
  const [day, setDay] = useState(null) // the test day a real try is for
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

  const stop = () => {
    setRunning(false)
    if (day) { setDay(null); setOpen(null) } // back to the test day, not the test's page
  }
  if (test && running) {
    return (
      <div className="program">
        <TestRun
          branded test={test} who={progress} practice={practice} day={day} onBack={stop} onSaved={reload} onDone={stop}
        />
      </div>
    )
  }
  if (test) {
    return (
      <div className="program">
        <TestPage
          branded official={!practice} test={test} tests={tests} player={player} practice={practice}
          onBack={() => setOpen(null)} onStart={practice ? () => setRunning(true) : undefined}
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
          <Now who={who} progress={progress} />
        </div>
      </header>

      <div className="tabs">
        {TABS.map(([key, label]) => <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>)}
      </div>

      {tab === 'day' && <TestDay program={program} tests={tests} player={player} onStart={(d, slug) => { setDay(d); setOpen(slug); setRunning(true) }} />}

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
            {s.tests.map((slug) => <TestRow key={slug} test={bySlug[slug]} onOpen={() => setOpen(slug)} />)}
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
        ? <Levels progress={progress} />
        : <p className="card">{who ? 'Loading…' : 'Choose a player above to see their levels.'}</p>)}
      {tab === 'leaders' && <Leaders start={progress?.team || 'men'} onPick={(id) => { pick(id); setTab('levels') }} />}
    </div>
  )
}

// The coach swaps the tests in a set: always one for each skill and a playing test.
function ChangeSet({ set, program, onSaved, onCancel }) {
  const [picked, setPicked] = useState(set.tests) // in the order of program.skills
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  async function save(e) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      onSaved(await api(`/program/sets/${set.key}`, { method: 'PUT', body: { tests: picked } }))
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  return (
    <form className="card" onSubmit={save}>
      <button type="button" className="plain" onClick={onCancel}>← Back</button>
      <h2 className="after-back">{set.name}</h2>
      <p>Pick one test for each skill. Test days you have already added keep the tests they had.</p>
      {program.skills.map((skill, i) => (
        <label key={skill}>{skill}
          <select value={picked[i]} onChange={(e) => setPicked(picked.map((p, j) => (j === i ? e.target.value : p)))}>
            {program.tests.filter((t) => t.skill === skill && t.slug !== 'tour_playing_test_level_22')
              .map((t) => <option key={t.slug} value={t.slug}>{t.name}{set.original[i] === t.slug ? ' (original)' : ''}</option>)}
          </select>
        </label>
      ))}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="go wide" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
      <button type="button" className="plain" style={{ marginTop: '0.6rem' }} onClick={() => setPicked(set.original)}>Use the original tests</button>
    </form>
  )
}

function Now({ who, progress }) {
  if (!progress) return <p>{who ? 'Loading…' : 'See where they stand, or enter their scores on a test day.'}</p>
  if (!progress.team) return <p>Levels are for players on the men's or women's team.</p>
  const { now, points, passed } = progress
  return (
    <>
      <div className="now">{!now ? 'All 22 levels done' : now.number ? `Level ${now.number}: ${skillAt(progress)}` : `${now.division} playing test`}</div>
      {now && <p>{now.stamp ? `${now.division}: ${stampName(now.stamp).toLowerCase()}` : 'Tour average'}, {now.needed} points</p>}
      <p>{points.toLocaleString()} Pre22ure points, {passed} of 22 levels</p>
    </>
  )
}

const skillAt = ({ now, divisions, tour }) => [...divisions.flatMap((d) => d.levels), ...tour].find((lv) => lv.number === now.number).skill

function Stamp({ on, children }) {
  return <span className={`stamp${on ? ' on' : ''}`}>{on ? '✓ ' : ''}{children}<span className="sr-only">{on ? ' earned' : ' not yet'}</span></span>
}

function Levels({ progress }) {
  const { divisions, tour, now } = progress
  const circle = (number, done) => `num${now?.number === number ? ' now' : done ? ' done' : ''}`
  return (
    <>
      {divisions.map((d) => (
        <section className="card" key={d.key}>
          <h2>{d.name}</h2>
          <p className="soft">{d.team_points} points makes the team. {d.lineup_points} makes the lineup.</p>
          <ul className="rows">
            {d.levels.map((lv) => (
              <li key={lv.number} className="line">
                <span className={circle(lv.number, lv.team)}>{lv.number}</span>
                <span className="main"><strong>{lv.skill}</strong></span>
                <span className="stamps"><Stamp on={lv.team}>Team</Stamp><Stamp on={lv.lineup}>Lineup</Stamp></span>
              </li>
            ))}
            <li className="line">
              <span className="main"><strong>Playing test</strong><span className="soft">Opens when all six are passed</span></span>
              <span className="stamps"><Stamp on={d.playing.team}>Team</Stamp><Stamp on={d.playing.lineup}>Lineup</Stamp></span>
            </li>
          </ul>
        </section>
      ))}
      <section className="card">
        <h2>The Tour</h2>
        <p className="soft">100 points is the Tour average. Level 22 is four Tour Playing Test rounds that average it.</p>
        <ul className="rows">
          {tour.map((lv) => (
            <li key={lv.number} className="line">
              <span className={circle(lv.number, lv.done)}>{lv.number}</span>
              <span className="main"><strong>{lv.skill}</strong>{lv.covers.length > 0 && <span className="soft">{lv.covers.join(' and ')}</span>}</span>
              <span className="stamps"><Stamp on={lv.done}>Tour</Stamp></span>
            </li>
          ))}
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
          ? 'Your best test day result on every test, in level points, added up. Practice and everyday skills tests do not count.'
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
