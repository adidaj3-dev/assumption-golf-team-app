import { useEffect, useState } from 'react'
import { formatToPar } from '../golf.js'
import { courseHandicap, formatIndex, formatStrokes, playedTee, teesOf, whole } from '../handicap.js'
import { allowanceFor, FORMATS, formatOf, leaderboard, MAX_PLAYERS, ownRound, setupProblem, sideName, slotsOf, wolfOn } from '../match.js'
import { createMatch, deleteMatch, finishMatch, forget, loadMatches, overlay, reopenMatch, saveScore, sendScores, useMatches } from '../matches.js'
import { newId, useStore } from '../store.js'
import theme from '@theme'
import { Choices, Icon, Page, Row, shortDate, swap } from '../ui.jsx'
import { BLANK, HoleForm, HoleHeader, Question, Stepper } from './Hole.jsx'
import { addPlayer, handicapText, PlayerFields, ready } from './Players.jsx'
import { CoursePick, HOLE_PARTS, usualTee } from './Rounds.jsx'

const REFRESH = 10000
const BASIS = [['net', 'Net'], ['gross', 'Gross']]

// ------------------------------------------------------------------ the list
export function Matches() {
  const { list } = useMatches()
  const { role } = useStore()
  const [error, setError] = useState(null)
  useEffect(() => { loadMatches().then(() => setError(null), (err) => setError(err.message)) }, [])
  const live = (list || []).filter((m) => m.status === 'live')
  const done = (list || []).filter((m) => m.status === 'final')

  return (
    <Page title="Match">
      <p>Play a friend or a group, with a live leaderboard on every phone.</p>
      {role === 'player' && <a className="primary" href="#/newmatch">Set up a match</a>}
      {error && <p className="error" role="alert">{error}</p>}
      {live.length > 0 && <><h2>Live now</h2><div className="rows">{live.map((m) => <Row key={m.id} live href={`/match/${m.id}`} icon="trophy" title={m.name} sub={`${formatOf(m.format).name}, ${m.courseName}`} />)}</div></>}
      {done.length > 0 && <><h2>Results</h2><div className="rows">{done.map((m) => <Row key={m.id} href={`/match/${m.id}`} icon="trophy" title={m.result.headline} sub={`${m.name}, ${m.courseName}, ${shortDate(m.createdAt)}`} />)}</div></>}
      {list?.length === 0 && !error && <div className="empty"><theme.Mascot size={120} /><p>{theme.noMatches}</p></div>}
    </Page>
  )
}

// -------------------------------------------------------------------- set up
export function NewMatch({ picked }) {
  const { courses, rounds, index, player, name: myName } = useStore()
  const { friends } = useMatches()
  const [courseId, setCourseId] = useState(picked || null)
  const course = courses.find((c) => c.id === courseId)
  const [name, setName] = useState('')
  const [format, setFormat] = useState('stroke')
  const [basis, setBasis] = useState('net')
  const [part, setPart] = useState('all')
  const [full, setFull] = useState(false)
  const [players, setPlayers] = useState(() => [addPlayer(null, { key: 'me', name: myName, handicap: handicapText(index) })])
  const [sideOf, setSideOf] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  useEffect(() => { loadMatches().catch(() => {}) }, [])

  if (!course) {
    return (
      <Page title="Set up a match" back="/match">
        <p>{courses.length ? 'Which course?' : 'Add the course first. You only do this once.'}</p>
        <CoursePick onPick={setCourseId} />
        <a className={courses.length ? 'secondary' : 'primary'} href="#/course/new/match">Add a course</a>
      </Page>
    )
  }

  const f = formatOf(format)
  const mine = usualTee(course, rounds)
  const length = teesOf(course).find((t) => t.name === mine).holes.length
  const tees = teesOf(course).filter((t) => t.holes.length === length)
  const holes = length === 9 || part !== 'all' ? 9 : 18
  const shown = players.map((p) => ({ ...p, tee: tees.some((t) => t.name === p.tee) ? p.tee : mine }))

  // Sides fill up in turn until someone is moved.
  const most = f.sides ? Math.min(f.sides[1], Math.max(f.sides[0], f.size ? Math.ceil(players.length / f.size) : f.sides[1])) : 0
  const letters = ['A', 'B', 'C', 'D'].slice(0, most)
  const usual = (i) => letters[f.versus || !f.size ? i % Math.max(1, Math.min(most, Math.max(2, Math.ceil(players.length / 2)))) : Math.min(most - 1, Math.floor(i / f.size))]
  const sideFor = (p, i) => (letters.includes(sideOf[p.key]) ? sideOf[p.key] : usual(i))
  const sides = letters.map((key) => {
    const members = shown.filter((p, i) => sideFor(p, i) === key)
    return { key, name: sideName(members.map((p) => ({ name: p.name || '?' }))), members: members.map((p) => p.key) }
  }).filter((s) => s.members.length)

  const usualAllowance = f.shared ? null : allowanceFor(f, sides)
  const typed = shown.map(ready)
  const problem = setupProblem({ format, players, sides, holes }) || (typed.every(Boolean) ? null : 'Every player needs a name.')
  const free = friends.filter((friend) => !players.some((p) => p.playerId === friend.id))
  const change = (key, next) => setPlayers(players.map((p) => (p.key === key ? next : p)))

  async function start() {
    setBusy(true)
    setError(null)
    const id = newId()
    try {
      await createMatch({
        id,
        data: {
          name: name.trim() || f.name, courseId: course.id, courseName: course.name, format, basis, allowance: full && usualAllowance ? 100 : usualAllowance, ownRound: ownRound(format),
          players: typed.map((p) => {
            const tee = playedTee(tees.find((t) => t.name === p.tee), part)
            return { key: p.key, playerId: p.key === 'me' ? player : p.playerId || null, name: p.name, index: p.index, tee, courseHandicap: whole(courseHandicap(p.index, tee)) }
          }),
          sides: f.sides ? sides : [],
        },
      })
      swap(`/match/${id}`)
    } catch (err) {
      setError(err.status === 0 ? 'Starting a match needs a signal, so everyone can see it. Try again in a moment.' : err.message)
      setBusy(false)
    }
  }

  return (
    <Page title="Set up a match" back="/match">
      <button type="button" className="row" onClick={() => setCourseId(null)}><span className="row-text"><strong>{course.name}</strong><small>Tap to pick another course</small></span></button>
      {length === 18 && <Choices label="Holes to play" value={part} onChange={setPart} options={HOLE_PARTS} />}
      <label>Match name (optional)<input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Sunday money game" /></label>

      <h2>Format</h2>
      <label>Game
        <select value={format} onChange={(e) => setFormat(e.target.value)}>{FORMATS.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
      </label>
      <p className="muted">{f.about}</p>
      <Choices label="Winner decided by" value={basis} onChange={setBasis} options={[['net', 'Net wins'], ['gross', 'Gross wins']]} />
      <p className="muted">{basis === 'net' ? 'Handicap strokes count. ' : 'Handicaps are left out of the result. '}You can look at either one on the leaderboard.</p>
      {basis === 'net' && usualAllowance != null && usualAllowance !== 100 && (
        <Choices label="Handicap used" value={full} onChange={setFull} options={[[false, `${usualAllowance}% of handicaps (standard)`], [true, 'Full handicaps']]} />
      )}
      {basis === 'net' && f.shared && <p className="muted">Each team gets a share of its players' handicaps: {f.shared.map((n) => `${n * 100}%`).join(', ')}{f.id === 'alt_shot' ? '' : ', lowest first'}.</p>}

      <h2>Players</h2>
      {shown.map((p, i) => (
        <div key={p.key}>
          <PlayerFields player={p} tees={tees} label={`Player ${i + 1}`} fixed={p.key === 'me' || Boolean(p.playerId)} onChange={(next) => change(p.key, next)} onRemove={p.key === 'me' ? undefined : () => setPlayers(players.filter((x) => x.key !== p.key))} />
          {f.sides && <Choices label={`Side for ${p.name || `player ${i + 1}`}`} value={sideFor(p, i)} onChange={(side) => setSideOf({ ...sideOf, [p.key]: side })} options={letters.map((l) => [l, `${f.versus ? 'Side' : 'Team'} ${l}`])} />}
        </div>
      ))}
      {players.length < MAX_PLAYERS && (
        <>
          {free.map((friend) => (
            <button key={friend.id} type="button" className="secondary" onClick={() => setPlayers([...players, addPlayer(null, { playerId: friend.id, name: friend.name, handicap: handicapText(friend.index) })])}>Add {friend.name}</button>
          ))}
          <button type="button" className="secondary" onClick={() => setPlayers([...players, addPlayer(null)])}>{free.length ? 'Add someone else' : 'Add a player'}</button>
        </>
      )}
      {basis === 'net' && players.some((p) => !p.handicap.trim()) && <p className="muted">Anyone with no handicap filled in gets no strokes.</p>}
      {f.id === 'wolf' && <p className="muted">The wolf goes in the order listed here.</p>}
      {problem && <p className="note">{problem}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy || Boolean(problem)} onClick={start}>{busy ? 'Starting' : 'Start match'}</button>
    </Page>
  )
}

// ------------------------------------------------------- one match, kept live
function useMatch(id) {
  const { open, pending } = useMatches()
  const [error, setError] = useState(null)
  useEffect(() => {
    let gone = false
    const read = () => {
      if (document.hidden) return
      sendScores(id).then(() => { if (!gone) setError(null) }, (err) => {
        if (gone) return
        if (err.status === 404) forget(id)
        setError(err)
      })
    }
    read()
    const timer = setInterval(read, REFRESH)
    document.addEventListener('visibilitychange', read)
    return () => { gone = true; clearInterval(timer); document.removeEventListener('visibilitychange', read) }
  }, [id])
  const saved = open[id]
  return { match: saved?.match, scores: saved ? overlay(saved.scores, pending[id]) : {}, waiting: Object.keys(pending[id] || {}).length, error }
}

const NotHere = ({ error }) => <Page title={error ? 'Match' : 'Loading'} back="/match">{error && <p className="error" role="alert">{error.message}</p>}</Page>

export function MatchPage({ id }) {
  const { match, scores, waiting, error } = useMatch(id)
  const { role, player } = useStore()
  const [basis, setBasis] = useState(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(null)
  if (!match) return <NotHere error={error} />

  const f = formatOf(match.format)
  const settled = leaderboard(match, scores)
  const view = basis || match.basis
  const board = view === match.basis ? settled : leaderboard({ ...match, basis: view }, scores)
  const final = match.status === 'final'

  async function act(work) {
    setBusy(true)
    setFailed(null)
    try {
      await work()
    } catch (err) {
      setFailed(err.status === 0 ? 'That needs a signal. Your scores are safe on this phone; try again in a moment.' : err.message)
    }
    setBusy(false)
  }

  function finish() {
    if (!settled.done && !window.confirm('Not every hole is scored yet. End the match with the scores so far?')) return
    act(async () => {
      await sendScores(id)
      await finishMatch(id, { headline: settled.headline, winners: settled.winners })
      window.scrollTo(0, 0)
    })
  }

  return (
    <Page title={match.name} back="/match">
      <p>{match.name !== f.name && `${f.name}, `}{match.courseName}, {shortDate(match.createdAt)}</p>
      <div className={final ? 'winner final' : 'winner'} aria-live="polite">
        {final && <theme.Mascot size={104} />}
        <strong>{final ? match.result.headline : settled.headline}</strong>
        <small>{final ? `Final, ${match.basis}` : `${settled.done ? 'Ready to post' : 'Live'}, ${match.basis} decides it`}</small>
      </div>
      {error && <p className="note">Not up to date: {error.status === 0 ? 'no signal' : error.message}.</p>}
      {waiting > 0 && <p className="note">Some scores are waiting for a signal. They send themselves.</p>}

      {role === 'player' && !final && <a className={settled.done ? 'secondary' : 'primary'} href={`#/match/${id}/score`}>Enter scores</a>}

      <h2>Leaderboard</h2>
      <Choices label="Show" value={view} onChange={setBasis} options={BASIS} />
      <Board match={match} board={board} />
      {board.log?.some((s) => s.winner) && <><h2>Skins won</h2><p>{board.log.filter((s) => s.winner).map((s) => `Hole ${s.hole}: ${s.winner}${s.skins > 1 ? ` (${s.skins})` : ''}`).join(', ')}</p></>}
      {board.carry > 0 && <p className="muted">{board.carry} {board.carry === 1 ? 'skin carries' : 'skins carry'} over{board.done ? ', never won' : ''}.</p>}
      {board.missing > 0 && <p className="note">The wolf still has to choose on {board.missing} {board.missing === 1 ? 'hole' : 'holes'}.</p>}
      {board.sets && <p>{board.sets.map((s, i) => `Holes ${i * 6 + 1} to ${i * 6 + 6}: ${s == null ? 'open' : s === 0 ? 'tied' : match.sides[s > 0 ? 0 : 1].name}`).join('. ')}.</p>}

      <h2>Hole by hole</h2>
      <HoleTable match={match} scores={scores} />

      {failed && <p className="error" role="alert">{failed}</p>}
      {role === 'player' && !final && <button className={settled.done ? 'primary' : 'secondary'} disabled={busy} onClick={finish}>{busy ? 'Saving' : 'End match and post the result'}</button>}
      {final && match.ownRound && <p className="muted">Everyone with the app has this round in their own rounds, stats and handicap.</p>}
      {final && !match.ownRound && <p className="muted">Teams shared a ball or a drive, so this one stays out of stats and handicaps.</p>}
      {role === 'player' && final && <button className="secondary" disabled={busy} onClick={() => act(() => reopenMatch(id))}>Fix a score</button>}
      {role === 'player' && match.by === player && (
        <button className="danger" disabled={busy} onClick={() => { if (window.confirm(`Delete this match for everyone?${final && match.ownRound ? ' Rounds already saved from it stay.' : ''}`)) act(async () => { await deleteMatch(id); swap('/match') }) }}>Delete match</button>
      )}
    </Page>
  )
}

// A phone fits about four columns, so what decides the match comes last.
function Board({ match, board }) {
  const f = formatOf(match.format)
  const points = ['stableford', 'skins', 'wolf', 'cup'].includes(f.id)
  const people = f.sides && !f.shared
  const totals = (r) => <><td>{r.gross ?? '–'}</td><td>{r.net ?? '–'}</td></>
  return (
    <table className="list board">
      <thead><tr><th scope="col">{f.sides ? 'Team' : 'Player'}</th><th scope="col">Thru</th><th scope="col">Gross</th><th scope="col">Net</th><th scope="col">{f.versus && f.id === 'match' ? 'Match' : f.id === 'skins' ? 'Skins' : points ? 'Points' : 'To par'}</th></tr></thead>
      {board.rows.map((r) => {
        const team = people && r.people.length > 1
        const own = people && !team ? r.people[0] : r // a side of one is just that player
        return (
        <tbody key={r.key}>
          <tr className={board.winners.includes(r.key) && board.winners.length < board.rows.length ? 'leading' : ''}>
            <th scope="row">{r.name}{!team && <small>{f.shared ? 'Team gets' : 'Gets'} {formatStrokes(own.strokes)}</small>}</th>
            <td>{r.thru || '–'}</td>{f.versus && team ? <><td /><td /></> : totals(own)}
            <td>{r.value == null ? '–' : f.id === 'match' ? board.unit(r.value) : points ? r.value : formatToPar(r.value)}</td>
          </tr>
          {team && r.people.map((p) => (
            <tr key={p.key} className="member"><th scope="row">{p.name}<small>Gets {formatStrokes(p.strokes)}</small></th><td>{p.thru || '–'}</td>{totals(p)}<td>{p.value == null ? '–' : formatToPar(p.value)}</td></tr>
          ))}
        </tbody>
        )
      })}
    </table>
  )
}

function HoleTable({ match, scores }) {
  const slots = slotsOf(match)
  const holes = match.players[0].tee.holes
  const nines = holes.length === 18 ? [[0, 9], [9, 18]] : [[0, 9]]
  return nines.map(([from, to]) => (
    <div className="scroll" key={from}>
      <table className="card">
        <thead>
          <tr><th scope="col">Hole</th>{holes.slice(from, to).map((h) => <th scope="col" key={h.number}>{h.number}</th>)}</tr>
          <tr><th scope="row">Par</th>{holes.slice(from, to).map((h) => <td key={h.number}>{h.par}</td>)}</tr>
        </thead>
        <tbody>
          {slots.map((s) => (
            <tr key={s.key}>
              <th scope="row">{s.name}</th>
              {holes.slice(from, to).map((h, i) => (
                <td key={h.number}>{scores[s.key]?.[from + i]?.strokes ?? '–'}{s.given[from + i] > 0 && <span className="dots" aria-label={`${s.given[from + i]} given`}>{'•'.repeat(s.given[from + i])}</span>}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ))
}

// ------------------------------------------------------------------- scoring
export function MatchScore({ id }) {
  const { match, scores, waiting, error } = useMatch(id)
  const { trackers, player } = useStore()
  const [index, setIndex] = useState(null)
  const [draft, setDraft] = useState(BLANK)
  if (!match) return <NotHere error={error} />
  if (match.status === 'final') return <Page title="This match is final" back={`/match/${id}`}><p>{match.result.headline}</p></Page>

  const f = formatOf(match.format)
  const slots = slotsOf(match)
  const count = match.players[0].tee.holes.length
  const missing = (i) => slots.some((s) => !scores[s.key]?.[i]) || (f.id === 'wolf' && !scores.wolf?.[i])
  const firstOpen = Array.from({ length: count }, (_, i) => i).find(missing) ?? count - 1
  // Picked once: filling in a hole must not jump to the next one by itself.
  if (index == null) setIndex(firstOpen)
  const at = index ?? firstOpen
  const mine = !f.shared && slots.find((s) => s.members[0].playerId === player)
  const others = slots.filter((s) => s !== mine)
  const hole = (mine || slots[0]).tee.holes[at]
  const board = leaderboard(match, scores)
  const lines = new Map(board.rows.flatMap((r) => r.people || [r]).map((r) => [r.key, r]))
  const wolf = f.id === 'wolf' && wolfOn(match, at)
  const pick = scores.wolf?.[at]

  function move(to) {
    setIndex(to)
    setDraft(BLANK)
    window.scrollTo(0, 0)
  }
  function scoreMine(form) {
    if (form.strokes) saveScore(id, mine.key, at, form)
    else setDraft(form)
  }
  const note = (s) => { const r = lines.get(s.key); return r?.thru ? `${formatToPar(r.toPar)} gross, ${formatToPar(r.netToPar)} net` : null }

  return (
    <main className="scoring">
      <div className="scoring-top">
        <button onClick={() => swap(`/match/${id}`)}>Leaderboard</button>
        <span className="muted">{waiting > 0 ? (error || !navigator.onLine ? 'Waiting for a signal' : 'Saving') : 'Saved'}</span>
      </div>
      <HoleHeader course={match.courseName} hole={hole} strokes={mine ? scores[mine.key]?.[at]?.strokes : null} />
      <p className="standing" aria-live="polite">{board.headline}</p>

      {wolf && (
        <Question label={`${wolf.name} is the wolf`} hint="Partner, or alone for 4 points" columns={2}>
          {match.players.filter((p) => p !== wolf).map((p) => <button key={p.key} aria-pressed={pick?.partner === p.key} onClick={() => saveScore(id, 'wolf', at, { partner: p.key })}>{p.name}</button>)}
          <button aria-pressed={Boolean(pick) && !pick.partner} onClick={() => saveScore(id, 'wolf', at, { partner: null })}>Alone</button>
        </Question>
      )}

      {mine && <HoleForm key={at} form={scores[mine.key]?.[at] || draft} onChange={scoreMine} hole={hole} trackers={trackers} given={mine.given[at]} />}

      <section className="group">
        <h2>{mine ? 'Everyone else' : 'Team scores'}</h2>
        {mine && <p className="muted">One person can keep them all, or each scores their own phone.</p>}
        {others.map((s) => (
          <Stepper key={s.key} name={s.name} par={s.tee.holes[at].par} given={s.given[at]} note={note(s)} value={scores[s.key]?.[at]?.strokes ?? null} onChange={(strokes) => saveScore(id, s.key, at, { ...scores[s.key]?.[at], strokes })} />
        ))}
      </section>

      <div className="scoring-next">
        {at > 0 && <button className="previous" onClick={() => move(at - 1)} aria-label="Previous hole"><Icon name="back" /></button>}
        <button onClick={() => (at === count - 1 ? swap(`/match/${id}`) : move(at + 1))}>{at === count - 1 ? 'See the leaderboard' : 'Next hole'}</button>
      </div>
    </main>
  )
}
