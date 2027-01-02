import { useState } from 'react'
import { api } from '../api.js'
import { formatScore } from '../pages/Program.jsx'
import { PROGRAM_LOGOS } from '../theme.js'

// Where each ball is played from, for the tests scored in strokes.
const SPOTS = { par_36: 6, par_18: 3 }
const DRIVE_POINTS = { fairway_long2: 4, fairway_long1: 3, fairway: 2, near_long2: 3, near_long1: 2, near: 1, miss: 0 }

// A drive is where it finished plus, unless it missed, how far it went: 'near' + '_long1'.
const splitDrive = (value) => {
  const [where, far] = value.split('_')
  return { where, far }
}
const driveDone = (value) => value === 'miss' || value.includes('_')
const driveCode = (value) => value.replace('_short', '')

const shotPoints = (yards, feet) => Math.max(0, Math.min(100, 112 - (4.5 * 100 * feet) / (yards * 3)))
const number = (text) => (String(text).trim() === '' ? NaN : Number(text))

// Logs one try at a test. Each kind of test has its own form; the server works out the score.
export default function ProgramScore({ test, who, onBack, onSaved, onDone }) {
  const women = who.team === 'women'
  const labels = {
    strokes: ['Short chip', 'Long chip', 'Bunker'].flatMap((s) => Array.from({ length: SPOTS[test.slug] }, (_, i) => `${s} ${i + 1}`)),
    drives: Array.from({ length: 14 }, (_, i) => `Drive ${i + 1}`),
    misses: test.yards?.map((y) => `${y} yards`),
    round: ['Score', 'Course rating', 'Slope'],
    total: [`Your score (${test.unit})`],
  }[test.entry]
  const [values, setValues] = useState(() => labels.map(() => ''))
  const [saving, setSaving] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)
  const set = (i, value) => setValues((all) => all.map((v, j) => (j === i ? value : v)))

  const nums = values.map(number)
  const ready = test.entry === 'drives' ? values.every(driveDone) : nums.every(Number.isFinite)
  const entered = values.filter((v) => v !== '').length

  let running = `${entered} of ${labels.length}`
  if (test.entry === 'strokes') running = `${nums.reduce((sum, n) => sum + (n || 0), 0)} strokes`
  if (test.entry === 'drives') running = `${values.reduce((sum, v) => sum + (driveDone(v) ? DRIVE_POINTS[driveCode(v)] : 0), 0)} points`
  if (test.entry === 'misses') {
    const points = nums.map((n, i) => (Number.isFinite(n) ? shotPoints(test.yards[i], n) : null)).filter((p) => p != null)
    running = points.length ? `${(points.reduce((a, b) => a + b, 0) / points.length).toFixed(1)} a shot` : '0 shots'
  }
  if (test.entry === 'round') running = ready ? formatScore(test, Math.round(((nums[0] - nums[1]) * 1130) / nums[2]) / 10) : ''
  if (test.entry === 'total') running = ''

  async function save(e) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const body = {
      strokes: () => ({ strokes: nums }),
      drives: () => ({ drives: values.map(driveCode) }),
      misses: () => ({ misses: nums.map((feet, i) => ({ yards: test.yards[i], feet })) }),
      round: () => ({ round: { score: nums[0], rating: nums[1], slope: nums[2] } }),
      total: () => ({ total: nums[0] }),
    }[test.entry]()
    try {
      setResult(await api(`/program/tests/${test.slug}/results`, { method: 'POST', body: { ...body, player_id: who.id } }))
      onSaved()
      window.scrollTo(0, 0)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  if (result) {
    return (
      <div className="card result">
        <img src={PROGRAM_LOGOS.ball} alt="" width="800" height="846" />
        <h2>{test.name}</h2>
        <div className="big">{formatScore(test, result.score)}</div>
        <p className="soft">{test.unit}</p>
        {result.level_points != null && <p><strong>{result.level_points} level points · {result.level}</strong></p>}
        {test.tries > 1 && <p className="soft">This is one try. A level is the average of {test.tries}.</p>}
        <button className="go wide" onClick={onDone}>Done</button>
      </div>
    )
  }

  const long = women ? [230, 250] : [270, 290]
  const distances = [['short', `Under ${long[0]}`], ['long1', `${long[0]}+`], ['long2', `${long[1]}+`]]
  const tap = (i, label, on, value) => (
    <button type="button" key={label} aria-pressed={on} onClick={() => set(i, value)}>{label}</button>
  )
  const taps = {
    strokes: (i) => <div className="tap">{[1, 2, 3, 4, 5, 6].map((n) => tap(i, n, values[i] === n, n))}</div>,
    drives: (i) => {
      const { where, far } = splitDrive(values[i])
      return (
        <div>
          <div className="tap">
            {[['fairway', 'Fairway'], ['near', 'Near'], ['miss', 'Miss']].map(([code, label]) => (
              tap(i, label, where === code, far && code !== 'miss' ? `${code}_${far}` : code)))}
          </div>
          {where && where !== 'miss' && (
            <div className="tap far">{distances.map(([code, label]) => tap(i, label, far === code, `${where}_${code}`))}</div>
          )}
        </div>
      )
    },
  }[test.entry]

  return (
    <form className="card" onSubmit={save}>
      <div className="bar">
        <img src={PROGRAM_LOGOS.wordOnNavy} alt="" width="900" height="389" />
        <output>{running}</output>
      </div>
      <button type="button" className="plain" onClick={onBack}>← Back</button>
      <h2 style={{ marginTop: '0.75rem' }}>{test.name}</h2>
      <p className="soft">For {who.full_name}. {test.scoring}</p>
      {test.entry === 'misses' && <p>Type how many feet each shot finished from the pin.</p>}

      {taps ? labels.map((label, i) => (
        <div className="shot" key={label} role="group" aria-label={label}>
          <span>{label}</span>
          {taps(i)}
        </div>
      )) : labels.map((label, i) => (
        test.entry === 'misses' ? (
          <div className="shot" key={i}>
            <span>{label}</span>
            <input inputMode="decimal" aria-label={`Shot ${i + 1}, ${label}, feet from the pin`} value={values[i]} onChange={(e) => set(i, e.target.value)} />
          </div>
        ) : (
          <label key={label}>{label}
            <input inputMode={test.signed ? 'text' : 'decimal'} value={values[i]} onChange={(e) => set(i, e.target.value)} />
          </label>
        )
      ))}
      {test.entry === 'total' && test.signed && <p className="soft">Use a minus sign for under, such as -2.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="go wide" disabled={!ready || saving}>{saving ? 'Saving…' : 'Save'}</button>
    </form>
  )
}
