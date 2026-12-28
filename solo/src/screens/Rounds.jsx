import { useState } from 'react'
import { firstOpenHole, formatToPar, greenHit, newestFirst, range, summarize } from '../golf.js'
import { newId, put, remove, useStore } from '../store.js'
import { Choices, go, Page, plural, Row, shortDate, Stats, swap } from '../ui.jsx'

const coursePar = (holes) => holes.reduce((total, h) => total + h.par, 0)

// ------------------------------------------------------------ start a round
export function PlayStart() {
  const { courses, rounds } = useStore()
  const [courseId, setCourseId] = useState(null)
  const [part, setPart] = useState('all')
  const course = courses.find((c) => c.id === courseId)

  // The course played most recently comes first.
  const lastPlayed = (c) => rounds.reduce((last, r) => (r.courseId === c.id && r.startedAt > last ? r.startedAt : last), '')
  const sorted = [...courses].sort((a, b) => lastPlayed(b).localeCompare(lastPlayed(a)) || a.name.localeCompare(b.name))

  function start() {
    const [from, to] = course.holes.length === 9 || part === 'all' ? [0, course.holes.length] : part === 'front' ? [0, 9] : [9, 18]
    const holes = course.holes.map((h, i) => ({ ...h, number: i + 1 })).slice(from, to)
    const round = {
      id: newId(), courseId: course.id, courseName: course.name, holes,
      scores: holes.map(() => null), startedAt: new Date().toISOString(), completedAt: null,
    }
    put('rounds', round)
    swap(`/play/${round.id}`)
  }

  if (!course) {
    return (
      <Page title="Play a round" back="/home">
        <p>{courses.length ? 'Which course?' : 'Add the course from its scorecard. You only do this once.'}</p>
        {sorted.map((c) => (
          <button key={c.id} className="row" onClick={() => { setCourseId(c.id); setPart('all') }}>
            <span className="row-text"><strong>{c.name}</strong><small>{c.holes.length} holes, par {coursePar(c.holes)}</small></span>
          </button>
        ))}
        <a className={courses.length ? 'secondary' : 'primary'} href="#/course/new">Add a course</a>
      </Page>
    )
  }

  return (
    <Page
      title={course.name}
      action={<a className="small" href={`#/course/${course.id}`}>Edit course</a>}
    >
      <p>{course.holes.length} holes, par {coursePar(course.holes)}</p>
      {course.holes.length === 18 && (
        <Choices label="Holes to play" value={part} onChange={setPart} options={[['all', '18 holes'], ['front', 'Front 9'], ['back', 'Back 9']]} />
      )}
      <button className="primary" onClick={start}>Start round</button>
      <button className="secondary" onClick={() => setCourseId(null)}>Pick another course</button>
    </Page>
  )
}

// ---------------------------------------------------------- add or edit course
export function CourseForm({ id }) {
  const { courses } = useStore()
  const saved = courses.find((c) => c.id === id)
  const [name, setName] = useState(saved?.name || '')
  const [count, setCount] = useState(saved?.holes.length || 18)
  // Always 18 here, so switching to 9 and back keeps what was typed.
  const [holes, setHoles] = useState(() => range(0, 17).map((i) => saved?.holes[i] || { par: 4, yards: null }))
  const used = holes.slice(0, count)
  const setHole = (i, change) => setHoles(holes.map((h, n) => (n === i ? { ...h, ...change } : h)))

  function save(e) {
    e.preventDefault()
    put('courses', { id: saved?.id || newId(), name: name.trim(), holes: used })
    swap('/start')
  }

  function removeCourse() {
    if (!window.confirm(`Delete ${saved.name}? Rounds you played there are kept.`)) return
    remove('courses', saved.id)
    swap('/start')
  }

  return (
    <Page title={saved ? 'Edit course' : 'Add a course'} back="/start">
      <form onSubmit={save}>
        <label>Course name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Add the tees too if you like" />
        </label>
        <Choices label="Number of holes" value={count} onChange={setCount} options={[[18, '18 holes'], [9, '9 holes']]} />
        <div className="holes-head"><span>Hole</span><span>Par</span><span>Yards (optional)</span></div>
        {used.map((h, i) => (
          <div className="hole-row" key={i}>
            <strong>{i + 1}</strong>
            <Choices label={`Par for hole ${i + 1}`} value={h.par} onChange={(par) => setHole(i, { par })} options={[[3, '3'], [4, '4'], [5, '5']]} />
            <input
              aria-label={`Yards for hole ${i + 1}`} inputMode="numeric" value={h.yards ?? ''}
              onChange={(e) => { const digits = e.target.value.replace(/\D/g, '').slice(0, 3); setHole(i, { yards: digits ? Number(digits) : null }) }}
            />
          </div>
        ))}
        <p className="par-total">Par {coursePar(used)}</p>
        <button className="primary" disabled={!name.trim()}>Save course</button>
      </form>
      {saved && <button className="danger" onClick={removeCourse}>Delete course</button>}
    </Page>
  )
}

// ------------------------------------------------------------------- history
export function Rounds() {
  const { rounds } = useStore()
  const list = newestFirst(rounds)
  return (
    <Page title="Rounds">
      {list.length === 0 && <><p>No rounds yet.</p><a className="primary" href="#/start">Play a round</a></>}
      {list.map((r) => {
        const total = summarize(r)
        return (
          <Row
            key={r.id}
            href={r.completedAt ? `/round/${r.id}` : `/play/${r.id}`}
            title={r.courseName}
            sub={r.completedAt ? `${shortDate(r.startedAt)}, ${total.strokes} strokes, ${plural(total.holes, 'hole')}` : `${shortDate(r.startedAt)}, not finished`}
            end={formatToPar(total.toPar)}
          />
        )
      })}
    </Page>
  )
}

// ----------------------------------------------------------------- scorecard
export function Scorecard({ id }) {
  const round = useStore().rounds.find((r) => r.id === id)
  if (!round) return <Page title="Round not found" back="/rounds" />

  const total = summarize(round)
  const halves = round.holes.length === 18 ? [['Out', 0, 9], ['In', 9, 18]] : [[null, 0, round.holes.length]]
  const mark = (yes) => (yes == null ? '–' : yes ? '✓' : '✗')

  function removeRound() {
    if (!window.confirm('Delete this round? This cannot be undone.')) return
    remove('rounds', round.id)
    swap('/rounds')
  }

  return (
    <Page title={round.courseName} back="/rounds">
      <p>{shortDate(round.startedAt)}{total.holes < round.holes.length && `, ended after ${plural(total.holes, 'hole')}`}</p>
      <Stats
        items={[
          ['Strokes', total.strokes || null],
          ['To par', formatToPar(total.toPar)],
          ['Putts', total.putts],
          ['Greens', total.greenHoles ? `${total.greens}/${total.greenHoles}` : null],
          ['Fairways', total.fairwayHoles ? `${total.fairways}/${total.fairwayHoles}` : null],
        ]}
      />
      <table className="scorecard">
        <thead><tr><th>Hole</th><th>Par</th><th>Score</th><th>Putts</th><th>Fairway</th><th>Green</th></tr></thead>
        {halves.map(([label, from, to]) => {
          const half = summarize(round, from, to)
          return (
            <tbody key={from}>
              {round.holes.slice(from, to).map((h, i) => {
                const s = round.scores[from + i]
                const diff = s ? s.strokes - h.par : 0
                return (
                  <tr key={h.number}>
                    <th scope="row"><a href={`#/play/${round.id}/${from + i + 1}`} aria-label={`Edit hole ${h.number}`}>{h.number}</a></th>
                    <td>{h.par}</td>
                    <td><span className={`mark ${diff < 0 ? 'under' : diff > 0 ? 'over' : ''} ${Math.abs(diff) > 1 ? 'double' : ''}`}>{s ? s.strokes : '–'}</span></td>
                    <td>{s?.putts ?? '–'}</td>
                    <td>{h.par === 3 ? '' : mark(s?.fairway)}</td>
                    <td>{mark(greenHit(s, h.par))}</td>
                  </tr>
                )
              })}
              {label && (
                <tr className="subtotal">
                  <th scope="row">{label}</th><td>{coursePar(round.holes.slice(from, to))}</td><td>{half.strokes || '–'}</td><td>{half.putts ?? '–'}</td>
                  <td>{half.fairwayHoles ? half.fairways : ''}</td><td>{half.greenHoles ? half.greens : ''}</td>
                </tr>
              )}
            </tbody>
          )
        })}
      </table>
      <p className="muted">Tap a hole number to fix it.</p>
      {firstOpenHole(round) !== -1 && (
        <button className="secondary" onClick={() => { put('rounds', { ...round, completedAt: null }); go(`/play/${round.id}`) }}>Keep playing this round</button>
      )}
      <button className="danger" onClick={removeRound}>Delete round</button>
    </Page>
  )
}
