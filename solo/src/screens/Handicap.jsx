import { useMemo, useState } from 'react'
import { formatToPar } from '../golf.js'
import { courseHandicap, formatIndex, formatStrokes, handicapAnalysis, outdoorHandicap, parseIndex, playedTee, scoreToImprove, teesOf, whole } from '../handicap.js'
import { saveSettings, useStore } from '../store.js'
import { Choices, Page, plural, shortDate, Stats as Numbers } from '../ui.jsx'
import { handicapText } from './Players.jsx'
import { LineChart } from './Stats.jsx'

export default function Handicap() {
  const { rounds, courses, handicap, index, role } = useStore()
  const here = useMemo(() => outdoorHandicap(rounds), [rounds])
  const source = handicap?.source || 'here'
  const [asking, setAsking] = useState(false)
  const mine = role === 'player'
  const typing = mine && (asking || source === 'ghin')
  const courseOf = new Map(rounds.map((r) => [r.id, r]))

  function pick(next) {
    if (next === 'ghin') return setAsking(true)
    setAsking(false)
    saveSettings({ handicap: { source: 'here', at: new Date().toISOString() } })
  }

  return (
    <Page title="Outdoor Handicap" back="/stats">
      <div className="index"><strong>{formatIndex(index)}</strong><span>{source === 'ghin' ? `GHIN handicap, entered ${shortDate(handicap.at)}` : index == null ? 'Not enough golf yet' : 'Worked out from your rounds'}</span></div>
      {mine && <Choices label="Where your handicap comes from" value={typing ? 'ghin' : 'here'} onChange={pick} options={[['here', 'Work it out for me'], ['ghin', 'I have a GHIN handicap']]} />}
      {typing && <GhinForm handicap={handicap} onSaved={() => setAsking(false)} />}
      {source === 'ghin' && <p className="muted">Update this when your GHIN number changes. {here.index != null ? `For comparison, your rounds here work out to ${formatIndex(here.index)}.` : ''}</p>}

      {here.index == null && (
        <p>{here.holes ? `${here.holes} of the 54 holes needed so far. ` : 'It takes 54 holes to start. '}Any mix of full 9 and 18-hole rounds counts, on courses with a rating and slope, in Play or in a match.</p>
      )}

      {here.history.length >= 2 && <LineChart title="Your handicap over time" points={here.history} lines={[['Handicap', (h) => h.index]]} format={formatIndex} read={(h) => `${h.course}, ${shortDate(h.at)}`} />}

      <Targets courses={courses} rounds={rounds} index={index} />

      {here.posted.length > 0 && (
        <>
          <h2>Rounds that count</h2>
          <table className="list">
            <thead><tr><th scope="col">Round</th><th scope="col">Rating of play</th><th scope="col">Counts</th></tr></thead>
            <tbody>{here.posted.map((p) => <tr key={p.id}><th scope="row">{courseOf.get(p.id)?.courseName}<small>{shortDate(p.at)}</small></th><td>{formatIndex(p.value)}</td><td>{p.counts ? '✓' : ''}</td></tr>)}</tbody>
          </table>
          <p className="muted">Each round is turned into one number for how well you played against that course's difficulty. Your handicap is the average of the best ones from your last 20.</p>
        </>
      )}
      {here.index != null && <a className="secondary" href="#/stats">Handicap analysis in Stats</a>}
      <p className="muted">Uses the same public formula as official handicaps, updated after every round. It is not an official handicap and is not connected to GHIN or the USGA. 9-hole rounds use a close estimate for the missing nine.</p>
    </Page>
  )
}

function GhinForm({ handicap, onSaved }) {
  const saved = handicap?.source === 'ghin' ? handicapText(handicap.index) : ''
  const [text, setText] = useState(saved)
  const value = parseIndex(text)
  return (
    <form onSubmit={(e) => { e.preventDefault(); saveSettings({ handicap: { source: 'ghin', index: value, at: new Date().toISOString() } }); onSaved() }}>
      <label>Your GHIN handicap<input value={text} onChange={(e) => setText(e.target.value)} maxLength={5} placeholder="14.2" autoComplete="off" /></label>
      {text.trim() !== '' && value == null && <p className="error">Use a number up to 54, like 14.2, or +1.5 for better than scratch.</p>}
      {text.trim() !== saved && <button className="secondary" disabled={value == null}>Save handicap</button>}
    </form>
  )
}

// What the handicap is worth on the course played last, from each set of tees.
function Targets({ courses, rounds, index }) {
  const latest = [...rounds].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).map((r) => courses.find((c) => c.id === r.courseId)).find(Boolean) || courses[0]
  const [picked, setPicked] = useState(null)
  const course = courses.find((c) => c.id === picked) || latest
  const rows = useMemo(() => (course && index != null ? teesOf(course).filter((t) => t.rating && t.slope).map((t) => {
    const tee = playedTee(t)
    return { name: t.name, strokes: whole(courseHandicap(index, tee)), target: scoreToImprove(rounds, tee) }
  }) : []), [course, index, rounds])
  if (index == null || !course) return null
  return (
    <>
      <h2>Strokes at each course</h2>
      {courses.length > 1 && <label>Course<select value={course.id} onChange={(e) => setPicked(e.target.value)}>{courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
      {rows.length === 0 ? <p className="muted">{course.name} has no rating and slope saved, so it can't be worked out there.</p> : (
        <table className="list">
          <thead><tr><th scope="col">Tees</th><th scope="col">Strokes you get</th>{rows.some((r) => r.target) && <th scope="col">Score to improve</th>}</tr></thead>
          <tbody>{rows.map((r) => <tr key={r.name}><th scope="row">{r.name}</th><td>{formatStrokes(r.strokes)}</td>{rows.some((x) => x.target) && <td>{r.target ? `${r.target} or better` : '–'}</td>}</tr>)}</tbody>
        </table>
      )}
    </>
  )
}

// In Stats: what the handicap says about where shots go.
export function Analysis({ rounds }) {
  const a = useMemo(() => handicapAnalysis(rounds), [rounds])
  if (!a) return null
  const signed = (n) => (n > 0 ? `+${n.toFixed(2)}` : n.toFixed(2))
  const [best, worst] = [...a.groups].sort((x, y) => x[1] - y[1]).filter((_, i, list) => i === 0 || i === list.length - 1)
  const said = (label) => (label.endsWith('third') ? `the ${label.toLowerCase()} of holes` : label.toLowerCase())
  const leak = [...a.leaks].sort((x, y) => y[1] - x[1])[0]
  return (
    <>
      <h2>Handicap analysis</h2>
      <p className="lead">
        {worst && worst[1] > best[1] && `Against your handicap you do best on ${said(best[0])} and lose the most on ${said(worst[0])}. `}
        {leak?.[1] > 0 && `Your biggest leak is ${leak[0].toLowerCase()}: ${leak[1]} a round.`}
      </p>
      <table className="list">
        <thead><tr><th scope="col">Net score per hole</th><th scope="col">Against par</th></tr></thead>
        <tbody>{a.groups.map(([label, v]) => <tr key={label}><th scope="row">{label}</th><td>{signed(v)}</td></tr>)}</tbody>
      </table>
      <p className="muted">Your score after your strokes come off. Under zero beats your handicap. Hardest and easiest go by the hole handicaps on the card.</p>
      <Numbers items={[
        ...(a.withStroke != null ? [['Net par or better, with a stroke', `${a.withStroke}%`]] : []),
        ...(a.withoutStroke != null ? [['Net par or better, no stroke', `${a.withoutStroke}%`]] : []),
        ...a.leaks.map(([label, v]) => [`${label}, per 18`, v]),
      ]} />
    </>
  )
}
