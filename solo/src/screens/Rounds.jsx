import { useEffect, useState } from 'react'
import { getLibraryCourse, listLibrary, sortTees } from '../library.js'
import { firstOpenHole, formatToPar, greenHit, newestFirst, range, summarize } from '../golf.js'
import { courseHandicap, formatIndex, formatStrokes, playedTee, strokesFor, teesOf, whole } from '../handicap.js'
import { newId, put, remove, server, useSession, useStore } from '../store.js'
import theme from '@theme'
import { Choices, go, Page, plural, Row, shortDate, Stats, swap } from '../ui.jsx'
import { addPlayer, PlayerFields, ready, TeePick } from './Players.jsx'

const coursePar = (holes) => holes.reduce((total, h) => total + h.par, 0)
const aboutTees = (tees) => `${tees[0].holes.length} holes, par ${coursePar(tees[0].holes)}${tees.length > 1 ? `, ${tees.length} tees` : ''}`

// The course played most recently comes first.
export function CoursePick({ onPick }) {
  const { courses, rounds } = useStore()
  const lastPlayed = (c) => rounds.reduce((last, r) => (r.courseId === c.id && r.startedAt > last ? r.startedAt : last), '')
  return [...courses].sort((a, b) => lastPlayed(b).localeCompare(lastPlayed(a)) || a.name.localeCompare(b.name)).map((c) => (
    <button key={c.id} type="button" className="row" onClick={() => onPick(c.id)}>
      <span className="row-text"><strong>{c.name}</strong><small>{aboutTees(teesOf(c))}</small></span>
    </button>
  ))
}

// The tee last played there, or the longest.
export const usualTee = (course, rounds) => {
  const tees = teesOf(course)
  const last = newestFirst(rounds).find((r) => r.courseId === course.id && tees.some((t) => t.name === r.tee))
  return last?.tee || tees[0].name
}

export const HOLE_PARTS = [['all', '18 holes'], ['front', 'Front 9'], ['back', 'Back 9']]

// ------------------------------------------------------------ start a round
export function PlayStart({ picked }) {
  const { courses, rounds, index } = useStore()
  const [courseId, setCourseId] = useState(picked || null)
  const course = courses.find((c) => c.id === courseId)
  const [part, setPart] = useState('all')
  const [type, setType] = useState('casual')
  const [teeName, setTeeName] = useState(null)
  const [guests, setGuests] = useState([])

  if (!course) {
    return (
      <Page title="Play a round" back="/home">
        <p>{courses.length ? 'Which course?' : 'Pick a course from the library, or enter its scorecard. You only do this once.'}</p>
        <CoursePick onPick={(id) => { setCourseId(id); setPart('all'); setTeeName(null); setGuests([]) }} />
        <a className={courses.length ? 'secondary' : 'primary'} href="#/course/new">Add a course</a>
      </Page>
    )
  }

  const tees = teesOf(course)
  const tee = tees.find((t) => t.name === (teeName || usualTee(course, rounds))) || tees[0]
  const sameLength = tees.filter((t) => t.holes.length === tee.holes.length)
  const strokes = whole(courseHandicap(index, playedTee(tee, part)))

  function card(name, chosen, playerIndex) {
    const played = playedTee(chosen, part)
    return { name, tee: chosen.name, holes: played.holes, rating: played.rating, slope: played.slope, index: playerIndex, courseHandicap: whole(courseHandicap(playerIndex, played)), scores: played.holes.map(() => null) }
  }

  function start() {
    const { name: _, ...mine } = card('', tee, index)
    const round = {
      id: newId(), courseId: course.id, courseName: course.name, type, ...mine, startedAt: new Date().toISOString(), completedAt: null,
      ...(guests.length ? { guests: guests.map((g) => { const p = ready(g); return card(p.name, sameLength.find((t) => t.name === g.tee) || tee, p.index) }) } : {}),
    }
    put('rounds', round)
    swap(`/play/${round.id}`)
  }

  return (
    <Page title={course.name} action={<a className="small" href={`#/course/${course.id}`}>Edit course</a>}>
      <p>{aboutTees([tee])}</p>
      <TeePick label="Your tees" tees={tees} value={tee.name} onChange={setTeeName} />
      {tee.holes.length === 18 && <Choices label="Holes to play" value={part} onChange={setPart} options={HOLE_PARTS} />}
      <Choices label="Kind of round" value={type} onChange={setType} options={[['casual', 'Casual'], ['tournament', 'Tournament']]} />
      <p className="muted">
        {index == null ? <>No handicap yet, so net scores wait. <a href="#/handicap">Set one up</a></> : `Handicap ${formatIndex(index)}: you get ${formatStrokes(strokes)} ${Math.abs(strokes) === 1 ? 'stroke' : 'strokes'} here.`}
      </p>

      <h2>Playing with anyone?</h2>
      {guests.length === 0 && <p className="muted">Add up to 3 people and keep score for the group. Only your own round is saved.</p>}
      {guests.map((g, i) => (
        <PlayerFields
          key={g.key} player={g} tees={sameLength} label={`Player ${i + 2}`}
          onChange={(next) => setGuests(guests.map((x) => (x.key === g.key ? next : x)))} onRemove={() => setGuests(guests.filter((x) => x.key !== g.key))}
        />
      ))}
      {guests.length < 3 && <button className="secondary" onClick={() => setGuests([...guests, addPlayer(tee.name)])}>Add a player</button>}
      <button className="primary" onClick={start} disabled={!guests.every(ready)}>Start round</button>
      <button className="secondary" onClick={() => setCourseId(null)}>Pick another course</button>
    </Page>
  )
}

// ---------------------------------------------------------- add or edit course
const inRange = (v, low, high) => { const n = Number(String(v).replace(',', '.')); return v !== '' && n >= low && n <= high ? n : null }
// Always 18 holes here, so switching to 9 and back keeps what was typed.
const openTee = (t) => ({ ...t, rating: t.rating ?? '', slope: t.slope ?? '', holes: range(0, 17).map((i) => t.holes[i] || { par: 4, yards: null }) })
const digits = (text, most) => { const d = text.replace(/\D/g, '').slice(0, most); return d ? Number(d) : null }

// After adding a course, `then` says where to go: starting a round or a match.
export function CourseForm({ id, then = 'start' }) {
  const { courses } = useStore()
  const { courseSearch } = useSession()
  const saved = courses.find((c) => c.id === id)
  const [name, setName] = useState(saved?.name || '')
  const [tees, setTees] = useState(() => (saved ? teesOf(saved) : [{ name: 'Tees', holes: [] }]).map(openTee))
  const [count, setCount] = useState(saved ? teesOf(saved)[0].holes.length : 18)
  const [at, setAt] = useState(0)
  const tee = tees[at]
  const used = tee.holes.slice(0, count)
  const lowest = count === 9 ? 25 : 50 // some nine-hole cards give the rating for nine
  const badRating = (t) => (t.rating !== '' && !inRange(t.rating, lowest, 85)) || (t.slope !== '' && !inRange(t.slope, 55, 155))
  const badHoles = (t) => { const si = t.holes.slice(0, count).map((h) => h.si).filter(Boolean); return si.some((n) => n > 18) || new Set(si).size !== si.length }
  const names = tees.map((t) => t.name.trim())
  const problem = !names.every(Boolean) ? 'Every set of tees needs a name.'
    : new Set(names).size !== names.length ? 'Two sets of tees have the same name.'
      : tees.some(badRating) ? `Rating is between ${lowest} and 85, and slope between 55 and 155.`
        : tees.some(badHoles) ? 'Each hole handicap is used once, from 1 to 18.' : null
  const setTee = (change) => setTees(tees.map((t, i) => (i === at ? { ...t, ...change } : t)))
  const setHole = (i, change) => setTee({ holes: tee.holes.map((h, n) => (n === i ? { ...h, ...change } : h)) })

  function save(e) {
    e.preventDefault()
    add({ id: saved?.id || newId(), name: name.trim(), tees: tees.map((t) => ({ ...t, name: t.name.trim(), holes: t.holes.slice(0, count), rating: inRange(t.rating, lowest, 85), slope: inRange(t.slope, 55, 155) })) })
  }

  function add(course) {
    put('courses', course)
    swap(`/${then === 'match' ? 'newmatch' : 'start'}/${course.id}`)
  }

  function removeCourse() {
    if (!window.confirm(`Delete ${saved.name}? Rounds you played there are kept.`)) return
    remove('courses', saved.id)
    swap('/start')
  }

  return (
    <Page title={saved ? 'Edit course' : 'Add a course'} back={then === 'match' ? '/newmatch' : '/start'}>
      {!saved && <><CourseSearch online={courseSearch} onPick={add} /><h2>Or enter it yourself</h2></>}
      <form onSubmit={save}>
        <label>Course name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></label>
        <Choices label="Number of holes" value={count} onChange={setCount} options={[[18, '18 holes'], [9, '9 holes']]} />
        {tees.length > 1 && <Choices label="Tees to edit" value={at} onChange={setAt} options={tees.map((t, i) => [i, t.name || 'Unnamed'])} />}
        <label>Tee name<input value={tee.name} onChange={(e) => setTee({ name: e.target.value })} maxLength={30} placeholder="Blue" /></label>
        <div className="holes-head"><span>Hole</span><span>Par</span><span>Yards</span><span>Hdcp</span></div>
        {used.map((h, i) => (
          <div className="hole-row" key={i}>
            <strong>{i + 1}</strong>
            <Choices label={`Par for hole ${i + 1}`} value={h.par} onChange={(par) => setHole(i, { par })} options={[3, 4, 5, ...(h.par === 6 ? [6] : [])].map((n) => [n, String(n)])} />
            <input aria-label={`Yards for hole ${i + 1}`} inputMode="numeric" value={h.yards ?? ''} onChange={(e) => setHole(i, { yards: digits(e.target.value, 3) })} />
            <input aria-label={`Handicap of hole ${i + 1}`} inputMode="numeric" value={h.si ?? ''} onChange={(e) => setHole(i, { si: digits(e.target.value, 2) })} />
          </div>
        ))}
        <p className="par-total">Par {coursePar(used)}</p>
        <div className="pair">
          <label>Rating<input inputMode="decimal" value={tee.rating} onChange={(e) => setTee({ rating: e.target.value })} placeholder={count === 9 ? '35.6' : '71.2'} /></label>
          <label>Slope<input inputMode="numeric" value={tee.slope} onChange={(e) => setTee({ slope: e.target.value })} placeholder="128" /></label>
        </div>
        <p className="muted">Rating and slope let the round count toward your handicap. The hole handicap (1 is the hardest) says where strokes fall. All three are on the scorecard, and optional.</p>
        {problem && <p className="error">{problem}</p>}
        <button type="button" className="secondary" onClick={() => { setTees([...tees, { ...tee, name: '', rating: '', slope: '', front: null, back: null, holes: tee.holes.map((h) => ({ ...h, yards: null })) }]); setAt(tees.length) }}>Add another set of tees</button>
        {tees.length > 1 && <button type="button" className="danger" onClick={() => { setTees(tees.filter((_, i) => i !== at)); setAt(0) }}>Remove {tee.name || 'these'} tees</button>}
        <button className="primary" disabled={!name.trim() || Boolean(problem)}>Save course</button>
      </form>
      {saved && <button className="danger" onClick={removeCourse}>Delete course</button>}
    </Page>
  )
}

// The course library first, then every course online if that is turned on.
// Either way every set of tees comes along.
function CourseSearch({ online, onPick }) {
  const [query, setQuery] = useState('')
  const [library, setLibrary] = useState(null)
  const [found, setFound] = useState(null)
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

  async function getOnline(c) {
    const { name, tees } = await server('courses.get', { id: c.id })
    if (!tees.length) throw new Error('There is no full scorecard for this one. Enter it yourself.')
    return { id: `web-${c.id}`, name: name.slice(0, 80), tees: sortTees(tees) }
  }

  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const matches = (library || []).filter((c) => words.every((w) => `${c.name} ${c.place}`.toLowerCase().includes(w)))

  return (
    <section>
      <form onSubmit={(e) => { e.preventDefault(); if (online) ask(async () => setFound((await server('courses.search', { query })).courses)) }}>
        <label>Find a course<input type="search" value={query} onChange={(e) => { setQuery(e.target.value); setFound(null) }} placeholder="Course name or town" /></label>
        {online && <button className="secondary" disabled={busy || query.trim().length < 3}>{busy ? 'Looking' : 'Search all courses'}</button>}
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {!library && busy && <p className="muted">Loading courses</p>}
      {library && <h2>Course library</h2>}
      {library && matches.length === 0 && <p>{words.length ? 'Not in the library.' : 'The library is empty.'}{online && words.length > 0 && ' Try Search all courses.'}</p>}
      {matches.slice(0, 12).map((c) => (
        <button key={c.id} className="row" disabled={busy} onClick={() => ask(async () => onPick(await getLibraryCourse(c)))}>
          <span className="row-text"><strong>{c.name}</strong><small>{[c.place, plural(c.teeIds.length, 'tee')].filter(Boolean).join(', ')}</small></span>
        </button>
      ))}
      {matches.length > 12 && <p className="muted">{matches.length - 12} more. Type a name to narrow it down.</p>}
      {found && <h2>All courses</h2>}
      {found?.length === 0 && <p>No match. Try just the club name.</p>}
      {found?.map((c) => (
        <button key={c.id} className="row" disabled={busy} onClick={() => ask(async () => onPick(await getOnline(c)))}>
          <span className="row-text"><strong>{c.name}</strong><small>{c.place}</small></span>
        </button>
      ))}
    </section>
  )
}

// ------------------------------------------------------------------- history
const KIND = { tournament: ', tournament', match: ', match' }

export const GrossNet = ({ total }) => (
  <span className="gross-net">
    <span>{total.strokes || '–'}<small>Gross</small></span>
    <span>{total.net ?? '–'}<small>Net</small></span>
  </span>
)

export function Rounds() {
  const { rounds, role } = useStore()
  const list = newestFirst(rounds)
  return (
    <Page title="Rounds">
      {list.length === 0 && <><div className="empty"><theme.Mascot size={120} /><p>{theme.noRounds}</p></div>{role === 'player' && <a className="primary" href="#/start">Play a round</a>}</>}
      {list.map((r) => {
        const total = summarize(r)
        return (
          <Row
            key={r.id}
            href={r.completedAt || role === 'coach' ? `/round/${r.id}` : `/play/${r.id}`}
            title={r.courseName}
            sub={r.completedAt ? `${shortDate(r.startedAt)}, ${plural(total.holes, 'hole')}${KIND[r.type] || ''}` : `${shortDate(r.startedAt)}, not finished`}
            end={<GrossNet total={total} />}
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
  const given = round.courseHandicap == null ? null : strokesFor(round.holes, round.courseHandicap)
  const mark = (yes) => (yes == null ? '–' : yes ? '✓' : '✗')

  function removeRound() {
    if (!window.confirm('Delete this round? This cannot be undone.')) return
    remove('rounds', round.id)
    swap('/rounds')
  }

  return (
    <Page title={round.courseName} back="/rounds">
      <p>{shortDate(round.startedAt)}{round.tee && `, ${round.tee} tees`}{KIND[round.type]}{total.holes < round.holes.length && `, ${plural(total.holes, 'hole')} played`}</p>
      <Stats
        items={[
          ['Gross', total.strokes || null],
          ['Net', total.net],
          ['Gross to par', formatToPar(total.toPar)],
          ['Net to par', formatToPar(total.netToPar)],
          ['Strokes given', formatStrokes(round.courseHandicap)],
          ['Putts', total.putts],
          ['Greens', total.greenHoles ? `${total.greens}/${total.greenHoles}` : null],
          ['Fairways', total.fairwayHoles ? `${total.fairways}/${total.fairwayHoles}` : null],
        ]}
      />
      <table className="scorecard">
        <thead><tr><th>Hole</th><th>Par</th><th>Gross</th><th>Net</th><th>Putts</th><th>Fwy</th><th>Green</th></tr></thead>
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
                    <td>{s && given ? s.strokes - given[from + i] : '–'}{given?.[from + i] > 0 && <span className="dots" aria-label={`${given[from + i]} given`}>{'•'.repeat(given[from + i])}</span>}</td>
                    <td>{s?.putts ?? '–'}</td>
                    <td>{h.par === 3 ? '' : mark(s?.fairway)}</td>
                    <td>{mark(greenHit(s, h.par))}</td>
                  </tr>
                )
              })}
              {label && (
                <tr className="subtotal">
                  <th scope="row">{label}</th><td>{coursePar(round.holes.slice(from, to))}</td><td>{half.strokes || '–'}</td><td>{half.net ?? '–'}</td><td>{half.putts ?? '–'}</td>
                  <td>{half.fairwayHoles ? half.fairways : ''}</td><td>{half.greenHoles ? half.greens : ''}</td>
                </tr>
              )}
            </tbody>
          )
        })}
      </table>
      <p className="muted">{given ? 'A dot is a stroke you get on that hole.' : 'Net shows up once you have a handicap.'}{mine && ' Tap a hole number to fix it.'}</p>
      {round.matchId && <a className="secondary" href={`#/match/${round.matchId}`}>See the match</a>}
      {mine && firstOpenHole(round) !== -1 && !round.matchId && (
        <button className="secondary" onClick={() => { put('rounds', { ...round, completedAt: null }); go(`/play/${round.id}`) }}>Keep playing this round</button>
      )}
      {mine && <button className="danger" onClick={removeRound}>Delete round</button>}
    </Page>
  )
}
