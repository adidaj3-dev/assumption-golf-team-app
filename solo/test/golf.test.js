import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { combinePoints, combineShots, greenHit, playerStats, summarize } from '../src/golf.js'
import { fromLibrary, groupLibrary } from '../src/library.js'
import { EMPTY, merge, outgoing } from '../src/store.js'

const COMBINES = JSON.parse(readFileSync(new URL('../src/combines.json', import.meta.url)))
const round = (pars, scores, day = '2026-06-01') => ({
  id: day, courseName: 'Test', startedAt: `${day}T12:00:00Z`, completedAt: `${day}T16:00:00Z`,
  holes: pars.map((par, i) => ({ par, yards: null, number: i + 1 })), scores,
})
const hole = (strokes, putts = null, fairway = null) => ({ strokes, putts, fairway })
const fill = (n, make) => Array.from({ length: n }, make)

test('a green counts as hit only when two putts would make par', () => {
  assert.equal(greenHit(hole(4, 2), 4), true)
  assert.equal(greenHit(hole(5, 3), 4), true)
  assert.equal(greenHit(hole(4, 1), 4), false)
  assert.equal(greenHit(hole(1, 0), 3), true)
  assert.equal(greenHit(hole(4), 4), null)
})

test('skipped putts and fairways are left out, never counted as misses', () => {
  const total = summarize(round([4, 4, 3], [hole(4, 2, true), hole(5), hole(3, 1)]))
  assert.deepEqual(
    [total.strokes, total.toPar, total.putts, total.greens, total.greenHoles, total.fairways, total.fairwayHoles],
    [12, 1, 3, 1, 2, 1, 1],
  )
})

test('averages keep 9 and 18 holes apart and leave out rounds ended early', () => {
  const stats = playerStats([
    round(fill(18, () => 4), fill(18, () => hole(5, 2)), '2026-06-01'),
    round(fill(18, () => 4), fill(18, () => hole(4, 2)), '2026-06-02'),
    round(fill(9, () => 4), fill(9, () => hole(5, 2)), '2026-06-03'),
    round(fill(18, () => 4), fill(18, (_, i) => (i < 3 ? hole(3, 1) : null)), '2026-06-04'),
  ])
  assert.deepEqual(stats.eighteen, { rounds: 2, average: 81, averageToPar: 9, best: 72, net: null })
  assert.deepEqual(stats.nine, { rounds: 1, average: 45, averageToPar: 9, best: 45, net: null })
  assert.equal(stats.holes, 48)
  assert.equal(stats.mix.reduce((t, [, n]) => t + n, 0), 48)
})

test('unfinished rounds do not count in stats', () => {
  assert.equal(playerStats([{ ...round([4], [hole(4)]), completedAt: null }]).rounds, 0)
})

test('every scored test can reach its top score, and no benchmark is above it', () => {
  for (const c of COMBINES) {
    const best = c.results.reduce((a, b) => (b.points > a.points || b.code === 'make' ? b : a)).code
    assert.equal(combinePoints(c, combineShots(c).map(() => best)), c.max_points, c.slug)
    for (const b of c.benchmarks) assert.ok(Number(b.range.split('-')[1]) <= c.max_points, c.slug)
  }
})

test('a ladder distance needs every putt', () => {
  const ladder = COMBINES.find((c) => c.scoring_type === 'ladder_completions')
  const results = combineShots(ladder).map(() => 'make')
  results[0] = 'miss'
  assert.equal(combinePoints(ladder, results), ladder.max_points - 1)
})

test('scrambling, three-putts and the extra stats count only holes where they were logged', () => {
  const stats = playerStats([round([4, 4, 4, 3], [
    { ...hole(4, 1, false), miss: 'left', club: 'Driver', firstPutt: '6-10', sand: true, penalties: 0 }, // missed green, saved par
    { ...hole(6, 3, false), miss: 'right', club: 'Driver', firstPutt: '6-10', penalties: 1 }, // missed green
    { ...hole(4, 2, true), club: 'Iron' }, // hit green
    hole(4), // nothing logged
  ])])
  assert.deepEqual(stats.scrambling, { pct: 50, of: 2 })
  assert.equal(stats.threePutts, 6)
  assert.deepEqual(stats.direction, [['Left', 33], ['Fairway', 33], ['Right', 33]])
  assert.deepEqual(stats.clubs, [{ club: 'Driver', pct: 0, of: 2 }, { club: 'Iron', pct: 100, of: 1 }])
  assert.deepEqual(stats.firstPutts, [{ length: '6-10', of: 2, made: 50, three: 50 }])
  assert.deepEqual(stats.sand, { pct: 100, of: 1 })
  assert.equal(stats.penalties, 4.5) // blank holes count as none
})


test('syncing sends changes, takes in others, and never loses an edit made meanwhile', () => {
  const [a, b] = [round([4], [hole(4)], '2026-06-01'), round([4], [hole(5)], '2026-06-02')]
  const start = { ...EMPTY, rounds: [a, b], dirty: { [a.id]: 'rounds', [b.id]: 'rounds', gone: 'courses' } }
  const sent = outgoing(start)
  assert.deepEqual(sent.map((i) => [i.id, !!i.deleted]), [[a.id, false], [b.id, false], ['gone', true]])

  const edited = { ...a, scores: [hole(3)] } // changed while the request was away
  const other = round([4], [hole(6)], '2026-06-03')
  const echo = [...sent.slice(0, 2), { id: other.id, kind: 'rounds', data: other }, { id: 'settings', kind: 'settings', data: { name: 'Sam', trackers: { club: true } } }]
  const next = merge({ ...start, rounds: [edited, b] }, sent, { items: echo, cursor: 9 })
  assert.deepEqual(next.dirty, { [a.id]: 'rounds' })
  assert.deepEqual(next.rounds.find((r) => r.id === a.id), edited)
  assert.equal(next.rounds.length, 3)
  assert.deepEqual([next.name, next.trackers, next.cursor], ['Sam', { club: true }, 9])

  const removed = merge(next, [], { items: [{ id: b.id, kind: 'rounds', deleted: true }], cursor: 10 })
  assert.equal(removed.rounds.some((r) => r.id === b.id), false)
})

test('a library course brings every tee, in hole order, and one with no full card is refused', () => {
  const holes = fill(18, (_, i) => ({ hole_number: 18 - i, par: i === 17 ? 5 : 4, yardage: i ? 400 : null, handicap: i + 1 }))
  const row = (tee, more) => ({ id: tee, external_id: '9', name: `Desert \u00b7 ${tee} (Men)`, tee_name: tee, city: 'Las Vegas', state: 'NV', holes, course_rating: '71.2', slope_rating: 128, ...more })
  const [listed] = groupLibrary([row('White'), row('Blue')])
  assert.deepEqual([listed.name, listed.place, listed.teeIds], ['Desert', 'Las Vegas, NV', ['White', 'Blue']])
  const course = fromLibrary(listed, [row('White'), row('Red', { gender: 'female', holes: holes.map((h) => ({ ...h, yardage: 450 })) }), row('Short', { holes: holes.slice(0, 7) })])
  assert.deepEqual([course.id, course.tees.map((t) => t.name)], ['lib-9', ['White', 'Red (women)']])
  assert.deepEqual([course.tees[0].holes[0], course.tees[0].rating], [{ par: 5, yards: 400, si: 18 }, 71.2])
  assert.throws(() => fromLibrary(listed, [row('Short', { holes: holes.slice(0, 7) })]))
})

test('the family item never replaces the settings', () => {
  const items = [
    { id: 'family', kind: 'settings', data: { title: 'Trip' } },
    { id: 'settings', kind: 'settings', data: { name: 'Pat', trackers: {} } },
  ]
  assert.equal(merge(EMPTY, [], { items, cursor: 2 }).name, 'Pat')
  assert.equal(merge({ ...EMPTY, name: 'Pat' }, [], { items: items.slice(0, 1), cursor: 3 }).name, 'Pat')
})
