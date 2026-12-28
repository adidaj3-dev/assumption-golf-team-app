import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { combinePoints, combineShots, greenHit, playerStats, summarize } from '../src/golf.js'
import { makeBackup, parseBackup } from '../src/store.js'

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
  assert.deepEqual(stats.eighteen, { rounds: 2, average: 81, averageToPar: 9, best: 72 })
  assert.deepEqual(stats.nine, { rounds: 1, average: 45, averageToPar: 9, best: 45 })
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

test('a backup restores what was saved, and bad files are refused', () => {
  const data = { name: 'Sam', courses: [], rounds: [round([4], [hole(4, 2, true)])], combines: [], drillLogs: [], backedUpAt: null }
  assert.deepEqual(parseBackup(makeBackup(data)), data)
  assert.throws(() => parseBackup('hello'), /not a backup/)
  assert.throws(() => parseBackup('{"rounds":[]}'), /not a backup/)
  assert.throws(() => parseBackup(makeBackup({ ...data, rounds: [{ id: 'x' }] })), /damaged/)
})
