import { useEffect, useState } from 'react'
import { getLibraryCourse, listLibrary } from '../library.js'
import { firstOpenHole, formatToPar, greenHit, newestFirst, range, summarize } from '../golf.js'
import { newId, put, remove, server, useSession, useStore } from '../store.js'
import { Choices, go, Page, plural, Row, shortDate, Stats, swap } from '../ui.jsx'

const coursePar = (holes) => holes.reduce((total, h) => total + h.par, 0)

// ------------------------------------------------------------ start a round
export function PlayStart({ picked }) {
  const { courses, rounds } = useStore()
  const [courseId, setCourseId] = useState(picked || null)
  const [part, setPart] = useState('all')
  const [type, setType] = useState('casual')
  const course = courses.find((c) => c.id === courseId)

  // The course played most recently comes first.
  const lastPlayed = (c) => rounds.reduce((last, r) => (r.courseId === c.id && r.startedAt > last ? r.startedAt : last), '')
  const sorted = [...courses].sort((a, b) => lastPlayed(b).localeCompare(lastPlayed(a)) || a.name.localeCompare(b.name))

  function start() {
    const [from, to] = course.holes.length === 9 || part === 'all' ? [0, course.holes.length] : part === 'front' ? [0, 9] : [9, 18]
    const holes = course.holes.map((h, i) => ({ ...h, number: i + 1 })).slice(from, to)
    const round = {
      id: newId(), courseId: course.id, courseName: course.name, type, holes,
      // The course's rating only fits all 18 holes.
      rating: holes.length === 18 ? course.rating : null, slope: holes.length === 18 ? course.slope : null,
      scores: holes.map(() => null), startedAt: new Date().toISOString(), completedAt: null,
    }
    put('rounds', round)
    swap(`/play/${round.id}`)
  }

  if (!course) {
    return (
      <Page title="Play a round" back="/home">
        <p>{courses.length ? 'Which course?' : 'Pick a course from the library, or enter its scorecard. You only do this once.'}</p>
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
      <Choices label="Kind of round" value={type} onChange={setType} options={[['casual', 'Casual'], ['tournament', 'Tournament']]} />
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
  const [rating, setRating] = useState(saved?.rating ?? '')
  const [slope, setSlope] = useState(saved?.slope ?? '')
  const { courseSearch } = useSession()
  const used = holes.slice(0, count)
  const inRange = (v, low, high) => { const n = Number(String(v).replace(',', '.')); return n >= low && n <= high ? n : null }
  const badRating = (rating !== '' && !inRange(rating, 50, 85)) || (slope !== '' && !inRange(slope, 55, 155))
  const setHole = (i, change) => setHoles(holes.map((h, n) => (n === i ? { ...h, ...change } : h)))

  function save(e) {
    e.preventDefault()
    add({ id: saved?.id || newId(), name: name.trim(), holes: used, rating: inRange(rating, 50, 85), slope: inRange(slope, 55, 155) })
  }

  function add(course) {
    put('courses', course)
    swap(`/start/${course.id}`)
  }

  function removeCourse() {
    if (!window.confirm(`Delete ${saved.name}? Rounds you played there are kept.`)) return
    remove('courses', saved.id)
    swap('/start')
  }

  return (
    <Page title={saved ? 'Edit course' : 'Add a course'} back="/start">
      {!saved && <><CourseSearch online={courseSearch} onPick={add} /><h2>Or enter it yourself</h2></>}
      <form onSubmit={save}>
        <label>Course name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Add the tees too if you like" />
        </label>
        <Choices label="Number of holes" value={count} onChange={setCount} options={[[18, '18 holes'], [9, '9 holes']]} />
        <div className="holes-head"><span>Hole</span><span>Par</span><span>Yards (optional)</span></div>
        {used.map((h, i) => (
          <div className="hole-row" key={i}>
            <strong>{i + 1}</strong>
            <Choices label={`Par for hole ${i + 1}`} value={h.par} onChange={(par) => setHole(i, { par })} options={[3, 4, 5, ...(h.par === 6 ? [6] : [])].map((n) => [n, String(n)])} />
            <input
              aria-label={`Yards for hole ${i + 1}`} inputMode="numeric" value={h.yards ?? ''}
              onChange={(e) => { const digits = e.target.value.replace(/\D/g, '').slice(0, 3); setHole(i, { yards: digits ? Number(digits) : null }) }}
            />
          </div>
        ))}
        <p className="par-total">Par {coursePar(used)}</p>
        {count === 18 && (
          <>
            <div className="pair">
              <label>Rating<input inputMode="decimal" value={rating} onChange={(e) => setRating(e.target.value)} placeholder="71.2" /></label>
              <label>Slope<input inputMode="numeric" value={slope} onChange={(e) => setSlope(e.target.value)} placeholder="128" /></label>
            </div>
            <p className={badRating ? 'error' : 'muted'}>{badRating ? 'Rating is between 50 and 85, and slope between 55 and 155.' : 'Optional, for your handicap estimate. Both are on the scorecard.'}</p>
          </>
        )}
        <button className="primary" disabled={!name.trim() || (count === 18 && badRating)}>Save course</button>
      </form>
      {saved && <button className="danger" onClick={removeCourse}>Delete course</button>}
    </Page>
  )
}

// The course library first, then every course online if that is turned on.
function CourseSearch({ online, onPick }) {
  const [query, setQuery] = useState('')
  const [library, setLibrary] = useState(null)
  const [found, setFound] = useState(null)
  const [course, setCourse] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function ask(work) {
    setBusy(true)
    setError(null)
    try {
      await work()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => { ask(async () => setLibrary(await listLibrary())) }, [])

  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const matches = (library || []).filter((c) => words.every((w) => c.name.toLowerCase().includes(w)))

  if (course) {
    return (
      <section>
        <h2>{course.name}: which tees?</h2>
        {course.tees.length === 0 && <p>There is no full scorecard for this one. Enter it yourself.</p>}
        {course.tees.map((t) => (
          <button
            key={t.name} className="row"
            onClick={() => onPick({ id: `web-${course.id}-${t.name}`.replace(/[^\w-]/g, '-').slice(0, 64), name: `${course.name}, ${t.name}`.slice(0, 80), holes: t.holes, rating: t.rating, slope: t.slope })}
          >
            <span className="row-text"><strong>{t.name}</strong><small>{t.holes.length} holes, par {coursePar(t.holes)}</small></span>
          </button>
        ))}
        <button className="secondary" onClick={() => setCourse(null)}>Back to search</button>
      </section>
    )
  }

  return (
    <section>
      <form onSubmit={(e) => { e.preventDefault(); if (online) ask(async () => setFound((await server('courses.search', { query })).courses)) }}>
        <label>Find a course<input type="search" value={query} onChange={(e) => { setQuery(e.target.value); setFound(null) }} placeholder="Course name" /></label>
        {online && <button className="secondary" disabled={busy || query.trim().length < 3}>{busy ? 'Looking' : 'Search all courses'}</button>}
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {!library && busy && <p className="muted">Loading courses</p>}
      {library && <h2>Course library</h2>}
      {library && matches.length === 0 && <p>{words.length ? 'Not in the library.' : 'The library is empty.'}{online && words.length > 0 && ' Try Search all courses.'}</p>}
      {matches.slice(0, 12).map((c) => (
        <button key={c.id} className="row" disabled={busy} onClick={() => ask(async () => onPick(await getLibraryCourse(c.id)))}>
          <span className="row-text"><strong>{c.name}</strong></span>
        </button>
      ))}
      {matches.length > 12 && <p className="muted">{matches.length - 12} more. Type a name to narrow it down.</p>}
      {found && <h2>All courses</h2>}
      {found?.length === 0 && <p>No match. Try just the club name.</p>}
      {found?.map((c) => (
        <button key={c.id} className="row" disabled={busy} onClick={() => ask(async () => setCourse({ id: c.id, ...(await server('courses.get', { id: c.id })) }))}>
          <span className="row-text"><strong>{c.name}</strong><small>{c.place}</small></span>
        </button>
      ))}
    </section>
  )
}

// ------------------------------------------------------------------- history
export function Rounds() {
  const { rounds, role } = useStore()
  const list = newestFirst(rounds)
  return (
    <Page title="Rounds">
      {list.length === 0 && <><p>No rounds yet.</p>{role === 'player' && <a className="primary" href="#/start">Play a round</a>}</>}
      {list.map((r) => {
        const total = summarize(r)
        return (
          <Row
            key={r.id}
            href={r.completedAt || role === 'coach' ? `/round/${r.id}` : `/play/${r.id}`}
            title={r.courseName}
            sub={r.completedAt ? `${shortDate(r.startedAt)}, ${total.strokes} strokes, ${plural(total.holes, 'hole')}${r.type === 'tournament' ? ', tournament' : ''}` : `${shortDate(r.startedAt)}, not finished`}
            end={formatToPar(total.toPar)}
          />
        )
      })}
    </Page>
  )
}

// ----------------------------------------------------------------- scorecard
export function Scorecard({ id }) {
  const { rounds, role } = useStore()
  const round = rounds.find((r) => r.id === id)
  const mine = role === 'player'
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
      <p>{shortDate(round.startedAt)}{round.type === 'tournament' && ', tournament'}{total.holes < round.holes.length && `, ${plural(total.holes, 'hole')} played`}</p>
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
                    <th scope="row">{mine ? <a href={`#/play/${round.id}/${from + i + 1}`} aria-label={`Edit hole ${h.number}`}>{h.number}</a> : h.number}</th>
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
      {mine && <p className="muted">Tap a hole number to fix it.</p>}
      {mine && firstOpenHole(round) !== -1 && (
        <button className="secondary" onClick={() => { put('rounds', { ...round, completedAt: null }); go(`/play/${round.id}`) }}>Keep playing this round</button>
      )}
      {mine && <button className="danger" onClick={removeRound}>Delete round</button>}
    </Page>
  )
}
