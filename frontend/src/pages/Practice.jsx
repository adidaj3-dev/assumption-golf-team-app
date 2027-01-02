import { useEffect, useState } from 'react'
import CustomCombine from '../components/CustomCombine.jsx'
import PlayerPicker from '../components/PlayerPicker.jsx'
import TestPage, { TestRow } from '../components/TestPage.jsx'
import TestRun from '../components/TestRun.jsx'
import { useTests } from '../components/useTests.js'
import { colors } from '../theme.js'
import { shared } from '../ui.js'
import Drills from './Drills.jsx'
import '../program.css'

const SECTIONS = [['tests', 'Skills Tests'], ['combine', 'Custom Combine'], ['drills', 'Drills']]

// Skills Tests & Drills: every test, a run of several back to back, and the drill library.
// `test` opens straight on one test, for the player themselves.
export default function Practice({ player, test, onTeam }) {
  const [section, setSection] = useState('tests')
  const [busy, setBusy] = useState(false) // in the middle of a test, the sections are put away
  return (
    <>
      {!busy && (
        <div style={styles.bar}>
          {SECTIONS.map(([key, label]) => (
            <button
              key={key} aria-pressed={section === key} onClick={() => setSection(key)}
              style={{ ...shared.segment, ...(section === key ? shared.segmentOn : {}) }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {section === 'drills'
        ? <Drills player={player} />
        : <Tests key={section} custom={section === 'combine'} player={player} start={test} onTeam={onTeam} onBusy={setBusy} />}
    </>
  )
}

function Tests({ custom, player, start, onTeam, onBusy }) {
  const tests = useTests(player, onTeam)
  const { program, players, who, pick, progress, error, reload, retry } = tests
  const [skill, setSkill] = useState('Short putting')
  const [open, setOpen] = useState(custom ? null : start) // a test's slug
  const [running, setRunning] = useState(false)
  useEffect(() => { window.scrollTo(0, 0) }, [open, running])
  useEffect(() => { onBusy(running) }, [running, onBusy])

  if (error) {
    return (
      <div className="program"><div className="card">
        <p className="error" role="alert">{error}</p>
        <button className="plain" onClick={retry}>Try again</button>
      </div></div>
    )
  }
  if (!program) return <div className="program"><div className="card">Loading…</div></div>
  if (custom) return <div className="program"><CustomCombine tests={tests} player={player} running={running} setRunning={setRunning} /></div>

  const test = program.tests.find((t) => t.slug === open)
  if (test && running) {
    return (
      <div className="program">
        <TestRun test={test} who={progress} onBack={() => setRunning(false)} onSaved={reload} onDone={() => setRunning(false)} />
      </div>
    )
  }
  if (test) {
    return (
      <div className="program">
        <TestPage test={test} tests={tests} player={player} onBack={() => setOpen(null)} onStart={() => setRunning(true)} />
      </div>
    )
  }
  return (
    <div className="program">
      <section className="card">
        <h2>Skills tests</h2>
        <PlayerPicker label="Scoring for" players={players} value={who} onChange={pick} me={player.id} />
        <p className="soft" style={{ margin: '0.5rem 0 1rem' }}>Practicing in pairs? Pick your partner to score for them on your phone.</p>
        <div className="skills">
          {program.skills.map((s) => <button key={s} aria-pressed={skill === s} onClick={() => setSkill(s)}>{s}</button>)}
        </div>
        <ul className="rows">
          {program.tests.filter((t) => t.skill === skill).sort((a, b) => b.core - a.core || a.practice - b.practice)
            .map((t) => <TestRow key={t.slug} test={t} mine={progress?.tests[t.slug]} onOpen={() => setOpen(t.slug)} />)}
        </ul>
      </section>
    </div>
  )
}

const styles = {
  bar: { ...shared.segments, maxWidth: 760, margin: '1.25rem auto 0', background: colors.white },
}
