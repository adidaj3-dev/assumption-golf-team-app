import test from 'node:test'
import assert from 'node:assert/strict'
import { allowanceFor, FORMATS, formatOf, leaderboard, setupProblem, slotsOf } from '../src/match.js'
import { courseHandicap, formatIndex, handicapAnalysis, outdoorHandicap, parseIndex, playedTee, scoreToImprove, strokesFor, whole } from '../src/handicap.js'
import { overlay } from '../src/matches.js'
import { EMPTY, withHandicap } from '../src/store.js'

const fill = (n, make) => Array.from({ length: n }, (_, i) => make(i))
const card = (n = 18, rating = 72, slope = 113) => ({ name: 'Blue', rating, slope, holes: fill(n, (i) => ({ par: 4, si: i + 1, number: i + 1 })) })
const day = (i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString()
const played = (over, i, n = 18, more = {}) => ({
  id: `r${i}`, courseName: 'T', startedAt: day(i), completedAt: day(i), ...card(n, n === 9 ? 36 : 72),
  scores: fill(n, (h) => ({ strokes: 4 + Math.floor(over / n) + (h < over % n ? 1 : 0) })), ...more,
})
const player = (key, index, tee = card()) => ({ key, name: key, index, tee })
const lines = (o) => Object.fromEntries(Object.entries(o).map(([k, list]) => [k, Object.fromEntries(list.flatMap((s, i) => (s == null ? [] : [[i, { strokes: s }]])))]))
const all = (n) => fill(18, () => n)
const match = (format, players, sides = [], more = {}) => ({ format, basis: 'gross', allowance: allowanceFor(formatOf(format), sides), players, sides, ...more })
const AB = (a, b) => [{ key: 'A', name: 'A', members: a }, { key: 'B', name: 'B', members: b }]

// ------------------------------------------------------------------ handicap
test('handicaps are read the way golfers write them', () => {
  assert.deepEqual(['14.2', '+2.1', '0', '14,2', '55', 'abc', ''].map(parseIndex), [14.2, -2.1, 0, 14.2, null, null, null])
  assert.deepEqual([formatIndex(-2.1), formatIndex(9), formatIndex(null)], ['+2.1', '9.0', '–'])
})

test('course handicap uses slope, and rating against par', () => {
  assert.equal(whole(courseHandicap(14.2, { ...card(18, 71, 130) })), 15) // 14.2 x 130/113 - 1 = 15.34
  assert.equal(whole(courseHandicap(-2, card())), -2)
  assert.equal(whole(courseHandicap(10, playedTee(card(), 'front'))), 5)
})

test('strokes go to the hardest holes, and a plus player gives them back on the easiest', () => {
  const given = strokesFor(card().holes, 20)
  assert.deepEqual([given[0], given[1], given[2], given.reduce((a, b) => a + b)], [2, 2, 1, 20])
  const plus = strokesFor(card().holes, -2)
  assert.deepEqual([plus[0], plus[16], plus[17]], [0, -1, -1])
  const unknown = strokesFor(card().holes.map(({ par }) => ({ par })), 2)
  assert.deepEqual(unknown.flatMap((n, i) => (n ? [i + 1] : [])), [1, 10])
})

test('a handicap needs 54 holes, then counts the right number of rounds', () => {
  assert.equal(outdoorHandicap([played(10, 0), played(12, 1)]).index, null)
  assert.equal(outdoorHandicap([played(10, 0), played(12, 1), played(14, 2)]).index, 8) // lowest, less 2
  assert.equal(outdoorHandicap(fill(4, (i) => played(10 + i, i))).index, 9)
  assert.equal(outdoorHandicap(fill(5, (i) => played(10 + i, i))).index, 10)
  assert.equal(outdoorHandicap(fill(20, (i) => played(10 + (i % 5), i))).index, 10.5) // best 8 of 20: four 10s, four 11s
  const { posted } = outdoorHandicap(fill(25, (i) => played(10, i)))
  assert.deepEqual([posted.length, posted.filter((p) => p.counts).length], [20, 8])
})

test('six nines make a handicap, and unfinished or unrated rounds do not count', () => {
  const nines = outdoorHandicap(fill(6, (i) => played(5, i, 9)))
  assert.deepEqual([nines.holes, nines.index], [54, 8])
  assert.equal(outdoorHandicap(fill(3, (i) => played(10, i, 18, { slope: null }))).holes, 0)
  assert.equal(outdoorHandicap(fill(3, (i) => ({ ...played(10, i), scores: all(null) }))).holes, 0)
})

test('one disaster hole is capped, and a run of bad golf cannot send a handicap far up', () => {
  const blowUp = played(10, 2)
  blowUp.scores[17] = { strokes: 15 }
  const [last] = outdoorHandicap([played(10, 0), played(10, 1), blowUp]).posted
  assert.equal(last.value, 15) // par + 5 at most before there is a handicap: 9 instead of 4
  const slump = outdoorHandicap([...fill(20, (i) => played(10, i)), ...fill(20, (i) => played(30, 20 + i))])
  assert.equal(slump.index, 15) // never more than 5 over the year's low
})

test('a far better round than usual pulls the handicap down further', () => {
  const steady = fill(8, (i) => played(20, i))
  assert.equal(outdoorHandicap(steady).index, 20)
  assert.equal(outdoorHandicap([...steady, played(12, 8)]).index, 16.3) // (12 + 20 + 20) / 3 - 1
})

test('the score to improve really does improve it', () => {
  const rounds = fill(8, (i) => played(20 + i, i))
  const target = scoreToImprove(rounds, card())
  const { index } = outdoorHandicap(rounds)
  assert.ok(outdoorHandicap([...rounds, played(target - 72, 9)]).index < index)
  assert.ok(outdoorHandicap([...rounds, played(target - 71, 9)]).index >= index)
})

test('the saved handicap follows new rounds, a GHIN number wins, and old rounds get a net score', () => {
  const start = { ...EMPTY, role: 'player', rounds: [played(10, 0), played(12, 1), played(14, 2)] }
  const next = withHandicap(start)
  assert.deepEqual([next.index, next.rounds[0].courseHandicap, Object.keys(next.dirty).sort()], [8, 8, ['r0', 'r1', 'r2', 'settings']])
  assert.equal(withHandicap({ ...next, dirty: {} }).dirty.settings, undefined)
  assert.equal(withHandicap({ ...next, handicap: { source: 'ghin', index: 5.5 } }).index, 5.5)
  // The coach looking changes nothing; the coach changing something does.
  assert.equal(withHandicap({ ...start, role: 'coach' }).index, null)
  assert.notEqual(withHandicap({ ...start, role: 'coach' }, true).index, null)
})

test('analysis compares net scores by how hard the hole is', () => {
  const a = handicapAnalysis([{ ...played(18, 0), courseHandicap: 6 }]) // bogeys everywhere, strokes on six
  assert.deepEqual(a.groups.slice(0, 3), [['Hardest third', 0], ['Middle third', 1], ['Easiest third', 1]])
  assert.deepEqual([a.withStroke, a.withoutStroke], [100, 0])
})

// ------------------------------------------------------------------- matches
test('stroke play ranks by net or gross', () => {
  const m = match('stroke', [player('Al', 0), player('Bo', 18)])
  const scores = lines({ Al: all(4), Bo: [5, ...all(5).slice(1, 17), 4] })
  assert.equal(leaderboard(m, scores).headline, 'Al wins at E')
  const net = leaderboard({ ...m, basis: 'net' }, scores)
  assert.deepEqual([net.headline, net.rows[0].gross, net.rows[0].net], ['Bo wins at -1 net', 89, 71])
})

test('match play closes out, and the higher handicap gets the difference', () => {
  const m = match('match', [player('Al', 10), player('Bo', 12)], AB(['Al'], ['Bo']), { basis: 'net' })
  assert.deepEqual(slotsOf(m).map((s) => s.strokes), [0, 2])
  const wins = leaderboard(m, lines({ Al: [5, 5, ...fill(14, (i) => (i < 5 ? 3 : 4))], Bo: all(4).slice(0, 16) }))
  assert.equal(wins.headline, 'A wins 3 and 2')
  const easy = leaderboard({ ...m, basis: 'gross' }, lines({ Al: all(3).slice(0, 10), Bo: all(4).slice(0, 10) }))
  assert.deepEqual([easy.headline, easy.done], ['A wins 10 and 8', true])
  const even = leaderboard({ ...m, basis: 'gross' }, lines({ Al: all(4), Bo: all(4) }))
  assert.deepEqual([even.headline, even.done, even.winners.length], ['The match is tied', true, 2])
  const last = leaderboard({ ...m, basis: 'gross' }, lines({ Al: [3, ...all(4).slice(1)], Bo: all(4) }))
  assert.equal(last.headline, 'A wins 1 up')
})

test('best ball takes the best on each hole, and team stroke play adds everyone', () => {
  const four = ['a', 'b', 'c', 'd'].map((k) => player(k, 0))
  const scores = lines({ a: [...fill(9, () => 3), ...fill(9, () => 5)], b: [...fill(9, () => 5), ...fill(9, () => 3)], c: all(4), d: all(4) })
  const sides = AB(['a', 'b'], ['c', 'd'])
  assert.equal(leaderboard(match('best_ball', four, sides), scores).headline, 'A wins at -18')
  assert.equal(leaderboard(match('team_stroke', four, sides), scores).headline, 'All tied at E')
  assert.equal(match('match', four, sides).allowance, 90)
  const named = [{ ...sides[0], name: 'Al and Bo' }, sides[1]]
  assert.equal(leaderboard(match('best_ball', four, named), scores).headline, 'Al and Bo win at -18')
})

test('stableford, skins with carries, and wolf add up', () => {
  const three = ['a', 'b', 'c'].map((k) => player(k, 0))
  const points = leaderboard(match('stableford', three), lines({ a: [3, 4, 5, 6, 2], b: [4], c: [5] }))
  assert.equal(points.rows[0].value, 3 + 2 + 1 + 0 + 5)
  const skins = leaderboard(match('skins', three), lines({ a: [4, 4, 3], b: [4, 4, 4], c: [5, 5, 5] }))
  assert.deepEqual([skins.rows[0].name, skins.rows[0].value, skins.carry], ['a', 3, 0])
  const scores = { ...lines({ a: [3, 4, 4], b: [4, 3, 4], c: [4, 4, 3] }), wolf: { 0: { partner: null }, 1: { partner: 'a' }, 2: { partner: 'a' } } }
  const wolf = leaderboard(match('wolf', three), scores)
  assert.deepEqual(Object.fromEntries(wolf.rows.map((r) => [r.key, r.value])), { a: 6, b: 1, c: 1 })
  assert.equal(leaderboard(match('wolf', three), { ...scores, wolf: {} }).missing, 3)
})

test('teams sharing a ball get a share of their handicaps', () => {
  const m = match('scramble_2', [player('a', 20), player('b', 10), player('c', 0), player('d', 0)], AB(['a', 'b'], ['c', 'd']), { basis: 'net' })
  assert.deepEqual(slotsOf(m).map((s) => s.strokes), [7, 0]) // 35% of 10 and 15% of 20, 6.5 rounded up
  assert.equal(leaderboard(m, lines({ A: all(4), B: all(4) })).headline, 'A wins at -7 net')
})

test('the six-hole cup gives three points a set, then holes won', () => {
  const m = match('cup', [player('a', 0), player('b', 0)], AB(['a'], ['b']))
  const scores = lines({ a: [...fill(6, () => 3), ...fill(5, () => 4), 5, ...fill(6, () => 4)], b: all(4) })
  assert.equal(leaderboard(m, scores).headline, 'A wins 4.5 to 4.5, on holes won')
})

test('setup is checked for every format, and an empty board never breaks', () => {
  const four = ['a', 'b', 'c', 'd'].map((k) => player(k, 9.4))
  for (const f of FORMATS) {
    const sides = f.size === 4 ? AB(['a', 'b', 'c', 'd'], ['e', 'f', 'g', 'h']) : AB(['a', 'b'], ['c', 'd'])
    const players = f.size === 4 ? [...four, ...['e', 'f', 'g', 'h'].map((k) => player(k, 9.4))] : four
    assert.equal(setupProblem({ format: f.id, players, sides, holes: 18 }), null, f.id)
    for (const basis of ['net', 'gross']) assert.equal(leaderboard(match(f.id, players, f.sides ? sides : [], { basis }), {}).done, false, f.id)
  }
  assert.match(setupProblem({ format: 'wolf', players: four.slice(0, 2), sides: [], holes: 18 }), /3 to 5/)
  assert.match(setupProblem({ format: 'cup', players: four, sides: AB(['a', 'b'], ['c', 'd']), holes: 9 }), /18 holes/)
  assert.match(setupProblem({ format: 'alt_shot', players: four, sides: AB(['a'], ['b', 'c', 'd']), holes: 18 }), /2 players/)
})

test('scores waiting on the phone cover what the server last said', () => {
  assert.deepEqual(overlay({ a: { 0: { strokes: 4 } } }, { 'a:0': { strokes: 5 }, 'b:3': { strokes: 3 } }), { a: { 0: { strokes: 5 } }, b: { 3: { strokes: 3 } } })
})
