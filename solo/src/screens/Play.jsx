import { useState } from 'react'
import { CLUBS, firstOpenHole, formatToPar, greenHit, PUTT_LENGTHS, range, scoreName, summarize } from '../golf.js'
import { put, remove, useStore } from '../store.js'
import { Icon, Page, Stats, swap } from '../ui.jsx'

const BLANK = { strokes: null, putts: null, fairway: null }
const FEWEST = 9 // score buttons shown before "More"

// Hole-by-hole scoring. With editHole (counted from 1) it fixes that one hole
// of a finished round and goes back to the scorecard.
export default function Play({ id, editHole }) {
  const { rounds, trackers } = useStore()
  const round = rounds.find((r) => r.id === id)
  const [index, setIndex] = useState(() => {
    if (!round) return 0
    if (editHole) return Math.min(Math.max(Number(editHole) || 1, 1), round.holes.length) - 1
    const open = firstOpenHole(round)
    return open === -1 ? round.holes.length - 1 : open
  })
  const [form, setForm] = useState(() => round?.scores[index] || BLANK)
  const [more, setMore] = useState(false)
  const [atTurn, setAtTurn] = useState(false)

  if (!round) return <Page title="Round not found" back="/home" />

  const hole = round.holes[index]
  const last = index === round.holes.length - 1
  const soFar = summarize(round)

  function withHole() {
    if (!form.strokes) return round
    return { ...round, scores: round.scores.map((s, i) => (i === index ? form : s)) }
  }

  function show(i, from) {
    setIndex(i)
    setForm(from.scores[i] || BLANK)
    setMore(false)
    window.scrollTo(0, 0)
  }

  function finish(played) {
    put('rounds', { ...played, completedAt: new Date().toISOString() })
    swap(`/round/${round.id}`)
  }

  function next() {
    const played = withHole()
    if (editHole) {
      put('rounds', played)
      swap(`/round/${round.id}`)
    } else if (last) {
      finish(played)
    } else {
      put('rounds', played)
      show(index + 1, played)
      if (index === 8 && round.holes.length === 18) setAtTurn(true)
    }
  }

  function previous() {
    const played = withHole()
    put('rounds', played)
    show(index - 1, played)
  }

  function saveAndExit() {
    put('rounds', withHole())
    swap(editHole ? `/round/${round.id}` : '/home')
  }

  function endEarly() {
    const played = withHole()
    const { holes } = summarize(played)
    if (holes === 0) {
      if (!window.confirm('Nothing is entered yet. Delete this round?')) return
      remove('rounds', round.id)
      swap('/home')
    } else if (window.confirm(`End this round after ${holes} hole${holes === 1 ? '' : 's'}?`)) {
      finish(played)
    }
  }

  if (atTurn) {
    const front = summarize(round, 0, 9)
    return (
      <Page title="At the turn">
        <Stats
          items={[
            ['Strokes', front.strokes],
            ['To par', formatToPar(front.toPar)],
            ['Putts', front.putts],
            ['Greens', front.greenHoles ? `${front.greens}/${front.greenHoles}` : null],
            ['Fairways', front.fairwayHoles ? `${front.fairways}/${front.fairwayHoles}` : null],
          ]}
        />
        <button className="primary" onClick={() => setAtTurn(false)}>Play the back 9</button>
      </Page>
    )
  }

  const showAll = more || form.strokes > FEWEST
  // At least one stroke gets the ball to the green, so putts stay under strokes.
  const tooMany = (putts) => form.strokes != null && putts >= form.strokes
  const set = (change) => setForm({ ...form, ...change })
  const pickStrokes = (strokes) => setForm({ ...form, strokes, putts: form.putts != null && form.putts >= strokes ? null : form.putts })
  const green = greenHit(form.strokes ? form : null, hole.par)

  return (
    <main className="scoring">
      <div className="scoring-top">
        <button onClick={saveAndExit}>Save and exit</button>
        {!editHole && <button onClick={endEarly}>End round</button>}
      </div>

      <header>
        <p>{round.courseName}</p>
        <h1>Hole {hole.number}</h1>
        <dl>
          <div><dd>{hole.par}</dd><dt>Par</dt></div>
          {hole.yards && <div><dd>{hole.yards}</dd><dt>Yards</dt></div>}
          {soFar.holes > 0 && !editHole && <div><dd>{formatToPar(soFar.toPar)}</dd><dt>Thru {soFar.holes}</dt></div>}
        </dl>
      </header>

      <Question label="Strokes" columns={5}>
        {range(1, showAll ? 15 : FEWEST).map((n) => (
          <button key={n} className="tall" aria-pressed={form.strokes === n} onClick={() => pickStrokes(n)}>{n}<small>{scoreName(n, hole.par)}</small></button>
        ))}
        {!showAll && <button className="tall more" onClick={() => setMore(true)}>More</button>}
      </Question>

      <Question label="Putts" columns={6}>
        {range(0, 5).map((n) => (
          <button key={n} disabled={tooMany(n)} aria-pressed={form.putts === n} onClick={() => setForm({ ...form, putts: form.putts === n ? null : n })}>{n}</button>
        ))}
      </Question>

      {trackers.firstPutt && form.putts > 0 && (
        <Pick label="First putt, feet" value={form.firstPutt} options={PUTT_LENGTHS.map((l) => [l, l])} onChange={(firstPutt) => set({ firstPutt })} />
      )}

      {hole.par > 3 && (trackers.direction ? (
        <Pick
          label="Fairway" value={form.fairway ? 'hit' : form.miss} options={[['left', 'Left'], ['hit', 'Hit'], ['right', 'Right']]}
          onChange={(v) => set({ fairway: v == null ? null : v === 'hit', miss: v === 'hit' ? null : v })}
        />
      ) : (
        <Pick inline label="Fairway hit" value={form.fairway} options={[[true, 'Yes'], [false, 'No']]} onChange={(fairway) => set({ fairway, miss: null })} />
      ))}

      {trackers.club && hole.par > 3 && (
        <Pick label="Club off the tee" value={form.club} options={CLUBS.map((c) => [c, c])} onChange={(club) => set({ club })} />
      )}
      {trackers.sand && (
        <Pick label="Greenside bunker" hint="Leave blank if you were not in one" value={form.sand} options={[[true, 'Up and down'], [false, 'Not saved']]} onChange={(sand) => set({ sand })} />
      )}
      {trackers.penalties && (
        <Pick label="Penalty strokes" hint="Leave blank if none" value={form.penalties} options={[1, 2, 3, 4].map((n) => [n, n])} onChange={(penalties) => set({ penalties })} />
      )}

      <p className="green-note" aria-live="polite">
        {green == null ? 'Pick strokes and putts to see if you hit the green in regulation.' : green ? 'Green in regulation' : 'Missed the green in regulation'}
      </p>

      <div className="scoring-next">
        {index > 0 && !editHole && <button className="previous" onClick={previous} aria-label="Previous hole"><Icon name="back" /></button>}
        <button onClick={next} disabled={!form.strokes}>{editHole ? 'Save hole' : last ? 'Finish round' : 'Next hole'}</button>
      </div>
    </main>
  )
}

// One choice, or none: tapping the chosen one again clears it.
function Pick({ label, hint, inline, value, options, onChange }) {
  return (
    <Question label={label} hint={hint} columns={options.length} inline={inline}>
      {options.map(([v, text]) => (
        <button key={String(v)} aria-pressed={value === v} onClick={() => onChange(value === v ? null : v)}>{text}</button>
      ))}
    </Question>
  )
}

function Question({ label, hint, columns, inline, children }) {
  return (
    <section className={inline ? 'question inline' : 'question'} role="group" aria-label={label}>
      <h2>{label}{hint && <small>{hint}</small>}</h2>
      <div className="tiles" style={{ '--columns': columns }}>{children}</div>
    </section>
  )
}
