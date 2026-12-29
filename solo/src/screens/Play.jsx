import { useState } from 'react'
import theme from '@theme'
import { firstOpenHole, formatToPar, summarize } from '../golf.js'
import { strokesFor } from '../handicap.js'
import { put, remove, useStore } from '../store.js'
import { Icon, Page, plural, Stats, swap } from '../ui.jsx'
import { BLANK, GroupTable, HoleForm, HoleHeader, Stepper } from './Hole.jsx'

// Hole-by-hole scoring. With editHole (counted from 1) it fixes that one hole
// of a finished round and goes back to the scorecard.
export default function Play({ id, editHole }) {
  const { rounds, trackers, name } = useStore()
  const round = rounds.find((r) => r.id === id)
  const [index, setIndex] = useState(() => {
    if (!round) return 0
    if (editHole) return Math.min(Math.max(Number(editHole) || 1, 1), round.holes.length) - 1
    const open = firstOpenHole(round)
    return open === -1 ? round.holes.length - 1 : open
  })
  const [form, setForm] = useState(() => round?.scores[index] || BLANK)
  const [stop, setStop] = useState(null) // 'turn' or 'end', between holes

  if (!round) return <Page title="Round not found" back="/home" />

  const hole = round.holes[index]
  const last = index === round.holes.length - 1
  const soFar = summarize(round)
  const guests = editHole ? [] : round.guests || []
  const given = (r) => (r.courseHandicap == null ? 0 : strokesFor(r.holes, r.courseHandicap)[index])

  function withHole() {
    if (!form.strokes) return round
    return { ...round, scores: round.scores.map((s, i) => (i === index ? form : s)) }
  }

  function show(i, from) {
    setIndex(i)
    setForm(from.scores[i] || BLANK)
    window.scrollTo(0, 0)
  }

  function scoreGuest(at, strokes) {
    put('rounds', { ...round, guests: round.guests.map((g, i) => (i === at ? { ...g, scores: g.scores.map((s, h) => (h === index ? { strokes } : s)) } : g)) })
  }

  // The people added to the group were only here for the day: their scores go,
  // and the round that is saved is the player's own.
  function finish({ guests: gone, ...played }) {
    put('rounds', { ...played, completedAt: new Date().toISOString() })
    swap(`/round/${round.id}`)
  }

  function end(played) {
    if (!guests.length) return finish(played)
    put('rounds', played)
    setStop('end')
    window.scrollTo(0, 0)
  }

  function next() {
    const played = withHole()
    if (editHole) {
      put('rounds', played)
      swap(`/round/${round.id}`)
    } else if (last) {
      end(played)
    } else {
      put('rounds', played)
      show(index + 1, played)
      if (index === 8 && round.holes.length === 18) setStop('turn')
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
    } else if (guests.length || window.confirm(`End this round after ${plural(holes, 'hole')}?`)) {
      end(played)
    }
  }

  const table = (from, to) => (
    <GroupTable
      rows={[{ key: 'me', name: name || 'You', handicap: round.courseHandicap, total: summarize(round, from, to) },
        ...guests.map((g, i) => ({ key: i, name: g.name, handicap: g.courseHandicap, total: summarize(g, from, to) }))]}
    />
  )

  if (stop === 'end') {
    const short = [round, ...guests].some((r) => firstOpenHole(r) !== -1)
    return (
      <Page title="Final scores">
        {table()}
        {short && <p className="note">Some holes have no score yet, so these totals are not all for the same holes.</p>}
        <p className="muted">Ending the round saves yours and erases everyone else's. Take a screenshot first if you want to keep it.</p>
        <button className="primary" onClick={() => finish(round)}>End round</button>
        <button className="secondary" onClick={() => setStop(null)}>Back to scoring</button>
      </Page>
    )
  }

  if (stop === 'turn') {
    const front = summarize(round, 0, 9)
    return (
      <Page title={theme.turn}>
        <p>Nine down, nine to go.</p>
        <Stats
          items={[
            ['Gross', front.strokes],
            ['Net', front.net],
            ['To par', formatToPar(front.toPar)],
            ['Putts', front.putts],
            ['Greens', front.greenHoles ? `${front.greens}/${front.greenHoles}` : null],
            ['Fairways', front.fairwayHoles ? `${front.fairways}/${front.fairwayHoles}` : null],
          ]}
        />
        {guests.length > 0 && table(0, 9)}
        <button className="primary" onClick={() => setStop(null)}>Play the back 9</button>
      </Page>
    )
  }

  return (
    <main className="scoring">
      <div className="scoring-top">
        <button onClick={saveAndExit}>Save and exit</button>
        {!editHole && <button onClick={endEarly}>End round</button>}
      </div>

      <HoleHeader
        course={round.courseName} hole={hole} strokes={form.strokes}
        facts={soFar.holes > 0 && !editHole ? [[`Gross thru ${soFar.holes}`, formatToPar(soFar.toPar)], ['Net', soFar.net == null ? null : formatToPar(soFar.netToPar)]] : []}
      />

      <HoleForm key={index} form={form} onChange={setForm} hole={hole} trackers={trackers} given={given(round)} />

      {guests.length > 0 && (
        <section className="group">
          <h2>Your group</h2>
          {guests.map((g, i) => {
            const total = summarize(g)
            return (
              <Stepper
                key={i} name={g.name} par={g.holes[index].par} given={given(g)} value={g.scores[index]?.strokes ?? null} onChange={(n) => scoreGuest(i, n)}
                note={total.holes > 0 ? `${formatToPar(total.toPar)} gross, ${formatToPar(total.netToPar)} net` : null}
              />
            )
          })}
        </section>
      )}

      <div className="scoring-next">
        {index > 0 && !editHole && <button className="previous" onClick={previous} aria-label="Previous hole"><Icon name="back" /></button>}
        <button onClick={next} disabled={!form.strokes}>{editHole ? 'Save hole' : last ? 'Finish round' : 'Next hole'}</button>
      </div>
    </main>
  )
}
