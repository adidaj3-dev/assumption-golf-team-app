import { useEffect, useState } from 'react'
import PlayerPicker from '../components/PlayerPicker.jsx'
import TestPage, { formatScore } from '../components/TestPage.jsx'
import { useTests } from '../components/useTests.js'
import '../program.css'

// `start` opens on one player. Anyone's results on every skills test they have done, next to D3, D2, D1 and Tour scores.
export default function SkillsTestStats({ player, start, backLabel = '← Back to stats', onBack }) {
  const tests = useTests(player, null, start)
  const { program, players, who, pick, progress, error, retry } = tests
  const [open, setOpen] = useState(null)
  useEffect(() => { window.scrollTo(0, 0) }, [open])

  const test = program?.tests.find((t) => t.slug === open)
  if (test) return <div className="program"><TestPage test={test} tests={tests} player={player} onBack={() => setOpen(null)} /></div>

  const done = progress && program?.tests.filter((t) => progress.tests[t.slug])
  return (
    <div className="program">
      <section className="card">
        <button className="plain" onClick={onBack}>{backLabel}</button>
        <h2 className="after-back">Skills test stats</h2>
        <PlayerPicker players={players} value={who} onChange={pick} me={player.id} />
        {error && <><p className="error" role="alert">{error}</p><button className="plain" onClick={retry}>Try again</button></>}
        {!error && who && !done && <p>Loading…</p>}
        {done?.length === 0 && <p style={{ marginTop: '1rem' }}>No skills tests done yet.</p>}
      </section>
      {done && program.skills.map((skill) => {
        const list = done.filter((t) => t.skill === skill)
        return list.length > 0 && (
          <section className="card" key={skill}>
            <h2>{skill}</h2>
            <ul className="rows">
              {list.map((t) => {
                const mine = progress.tests[t.slug]
                return (
                  <li key={t.slug}>
                    <button className="line" onClick={() => setOpen(t.slug)}>
                      <span className="main">
                        <strong>{t.name}</strong>
                        <span className="soft">
                          Average {formatScore(t, mine.average)}, best {formatScore(t, mine.best)}, from {mine.count} {mine.count === 1 ? 'try' : 'tries'}
                          {mine.level && <><br />{mine.level}</>}
                        </span>
                      </span>
                      {mine.level_points != null && <span className="pts">{mine.level_points}<small>points</small></span>}
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
