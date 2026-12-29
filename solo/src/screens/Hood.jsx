import { useEffect, useState } from 'react'
import { courseHandicap, outdoorHandicap, strokesFor, whole } from '../handicap.js'
import { allowanceFor, FORMATS, formatOf, leaderboard } from '../match.js'
import { LISTS, server, useSession, useStore } from '../store.js'
import { Page, shortDate, Stats } from '../ui.jsx'

// The engine checking itself, in the browser, on made-up rounds.
const fill = (n, make) => Array.from({ length: n }, (_, i) => make(i))
const tee = { name: 'Blue', rating: 72, slope: 113, holes: fill(18, (i) => ({ par: 4, si: i + 1, number: i + 1 })) }
const round = (over, day) => {
  const at = new Date(Date.UTC(2026, 0, 1 + day)).toISOString()
  return { id: `r${day}`, courseName: 'Check', startedAt: at, completedAt: at, ...tee, scores: fill(18, (h) => ({ strokes: 4 + (h < over ? 1 : 0) })) }
}
const scores = (o) => Object.fromEntries(Object.entries(o).map(([k, list]) => [k, Object.fromEntries(list.map((strokes, i) => [i, { strokes }]))]))
const people = (a, b) => [['Al', a], ['Bo', b]].map(([key, index]) => ({ key, name: key, index, tee }))
const play = (format, players, sides, card) => leaderboard({ format, basis: 'gross', allowance: allowanceFor(formatOf(format), sides), players, sides }, scores(card)).headline
const CHECKS = [
  ['14.2 index, 71.0 rating, 130 slope gives 15 strokes', () => whole(courseHandicap(14.2, { ...tee, rating: 71, slope: 130 })), 15],
  ['Fewer than 54 holes gives no handicap', () => outdoorHandicap([round(10, 0), round(12, 1)]).index, null],
  ['Three rounds use the lowest, less 2', () => outdoorHandicap([round(10, 0), round(12, 1), round(14, 2)]).index, 8],
  ['Twenty rounds use the best 8', () => outdoorHandicap(fill(20, (i) => round(10 + (i % 5), i))).index, 10.5],
  ['A 20 handicap gets two strokes on the two hardest holes', () => strokesFor(tee.holes, 20).filter((n) => n === 2).length, 2],
  ['A +2 gives strokes back on the two easiest holes', () => strokesFor(tee.holes, -2).slice(-3).join(), '0,-1,-1'],
  ['Low gross wins stroke play', () => play('stroke', people(0, 18), [], { Al: fill(18, () => 4), Bo: fill(18, () => 5) }), 'Al wins at E'],
  ['Match play stops when it cannot be caught', () => play('match', people(0, 0), [['A', 'Al'], ['B', 'Bo']].map(([key, m]) => ({ key, name: key, members: [m] })), { Al: fill(10, () => 3), Bo: fill(10, () => 4) }), 'A wins 10 and 8'],
]

function runChecks() {
  const from = performance.now()
  const results = CHECKS.map(([name, run, expected]) => {
    let got
    try { got = run() } catch (e) { got = e.message }
    return [name, got === expected, got]
  })
  return { results, ms: performance.now() - from }
}

const NOTES = [
  ['The phone is the source of truth while you play', 'Every tap is saved on the phone first and added to an outbox. A round finishes the same with no signal, and the outbox drains when one comes back.'],
  ['Sync is a cursor and a merge', 'The phone sends what changed, then asks for everything past the last change it read. A record edited while a request is in flight stays in the outbox, so the reply cannot overwrite it. If two devices edit the same record, the last one to sync wins.'],
  ['Matches merge hole by hole', 'Four phones can score one match at once, because each player and hole is saved on its own instead of one big card.'],
  ['One small door to the data', 'The browser holds no database keys. One edge function checks who is asking, then reads or writes only what they own. Playing together shares a name and a handicap, and nothing else.'],
  ['The rules are plain functions', `Handicaps, strokes and ${FORMATS.length} match formats take data in and give data out, with no screen and no network. That is why the checks above can run right here.`],
  ['One app, several looks', 'Each look is a folder: colors, art, words and icons, chosen when the app is built. The code underneath is the same for everyone.'],
]

export default function Hood() {
  const s = useStore()
  const { offline } = useSession()
  const [ping, setPing] = useState(null)
  const [checks, setChecks] = useState(null)
  const [cached, setCached] = useState(false)

  async function measure() {
    setPing(null)
    const from = performance.now()
    try { await server('me'); setPing(`${Math.round(performance.now() - from)} ms`) } catch { setPing('No signal') }
  }
  useEffect(() => {
    measure()
    setCached(!!navigator.serviceWorker?.controller)
  }, [])

  const waiting = Object.keys(s.dirty).length
  const size = Object.values(localStorage).reduce((n, v) => n + v.length, 0)
  const kept = LISTS.reduce((n, kind) => n + s[kind].length, 0)
  return (
    <Page title="Under the hood" back="/settings">
      <p>Built for people who tap the logo to see what happens. These numbers are live.</p>

      <h2>The system</h2>
      <ol className="system">
        <li><strong>This phone</strong><small>React, saved on the device, works offline</small><em>{waiting ? `${waiting} in the outbox` : 'Outbox empty'}</em></li>
        <li><strong>Edge function</strong><small>One endpoint: who are you, and is it yours?</small><em>{ping || 'Measuring'}{ping && !offline && ' round trip'}</em></li>
        <li><strong>Postgres and private storage</strong><small>Closed to browsers. Rounds, matches, swing videos</small><em>Change {s.cursor.toLocaleString()} read</em></li>
      </ol>
      <button className="secondary" onClick={measure}>Measure again</button>

      <h2>On this phone</h2>
      <Stats items={[['Records', kept], ['Stored', `${Math.max(1, Math.round(size / 1024))} KB`], ['Offline copy', cached ? 'Ready' : 'Not yet'], ['Version', __BUILD__.commit]]} />
      <p className="muted">Built {shortDate(__BUILD__.at)}.</p>

      <h2>Check the engine</h2>
      <p>The handicap and match rules can test themselves on this phone, against answers worked out by hand.</p>
      <button className="primary" onClick={() => setChecks(runChecks())}>{checks ? 'Run them again' : 'Run the checks'}</button>
      {checks && (
        <div aria-live="polite">
          <p className="lead checks-sum"><strong>{checks.results.filter(([, ok]) => ok).length} of {checks.results.length} passed</strong> in {checks.ms.toFixed(1)} ms</p>
          <ul className="checks">{checks.results.map(([name, ok, got]) => <li key={name} className={ok ? 'ok' : 'bad'}>{name}{!ok && `: got ${got}`}</li>)}</ul>
        </div>
      )}

      <h2>Why it is built this way</h2>
      {NOTES.map(([title, text]) => <details key={title}><summary>{title}</summary><p>{text}</p></details>)}
    </Page>
  )
}
