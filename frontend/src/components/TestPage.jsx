import { useState } from 'react'
import { api } from '../api.js'
import { PROGRAM_LOGOS } from '../theme.js'
import CombineTargets from './CombineTargets.jsx'
import PlayerPicker from './PlayerPicker.jsx'

const BASIS = {
  tour: 'The Tour score is published. The college scores are worked out from it.',
  calc: 'These are worked out from real Tour, scratch and 5-handicap results.',
  est: 'These are starting estimates, to adjust once the team has scores.',
  round: 'These come from real college team averages. The Tour and D3 scores are estimates.',
}

export function formatScore(test, value) {
  return `${test.signed && value > 0 ? '+' : ''}${value}`
}

// `mine` is the player's results on it, when there are any to show.
export function TestRow({ test, mine, onOpen }) {
  return (
    <li>
      <button className="line" onClick={onOpen}>
        <span className="main"><strong>{test.name}</strong><span className="soft">{test.setup}</span></span>
        {mine?.level_points != null && <span className="pts">{mine.level_points}<small>points</small></span>}
      </button>
    </li>
  )
}

// One test: how to do it, what each level scores, and the player's own results.
// `tests` comes from useTests. `official` is for the Pre22ure sets: it has no everyday results
// and is only taken on a test day. `practice` saves nothing.
export default function TestPage({ test, tests, player, practice, official, branded, onBack, onStart }) {
  const { players, who, pick, progress, reload } = tests
  const [error, setError] = useState(null)
  const mine = practice || official ? null : progress?.tests[test.slug]
  const tries = test.skill === 'Playing tests' ? 'rounds' : 'tries'

  async function remove(result) {
    if (!window.confirm('Delete this score?')) return
    try {
      await api(result.combine ? `/combines/sessions/${result.id}` : `/program/results/${result.id}`, { method: 'DELETE' })
      reload()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <>
      <div className="card">
        <button className="plain" onClick={onBack}>← Back</button>
        {branded && <img className="strip" src={PROGRAM_LOGOS.word} alt="" width="900" height="404" />}
        <h2 className={branded ? '' : 'after-back'}>{test.name}</h2>
        <p className="soft">{test.skill}</p>
        <h3>Set up</h3>
        <p>{test.setup}</p>
        <h3>How to do it</h3>
        <ol>{test.steps.map((s) => <li key={s}>{s}</li>)}</ol>
        <h3>Score</h3>
        <p>{test.scoring}</p>
        {official && <p className="note">This one counts on a test day only, with one try. Get ready for it on the Practice tab.</p>}
        {onStart && (
          <>
            {practice && <p className="note">Practice only. Your score shows at the end, then it's gone.</p>}
            <PlayerPicker label={practice ? 'Practicing' : 'Scoring for'} players={players} value={who} onChange={pick} me={player.id} />
            <button className="go wide" onClick={onStart} disabled={!progress}>{practice ? 'Practice this test' : 'Start this test'}</button>
          </>
        )}
      </div>

      <div className="card">
        <h3>{branded ? 'Score for each level' : 'Average score for each level'}</h3>
        <CombineTargets combine={test} team={progress?.team} signed={test.signed} />
        <p className="soft">
          {test.lower_is_better && 'Lower is better. '}{!branded && test.tries > 1 && `A level is the average of ${test.tries} ${tries}. `}{BASIS[test.basis]}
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
                {player.role === 'coach' && <button className="plain" onClick={() => remove(r)}>Delete</button>}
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
