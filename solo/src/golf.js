// The golf rules and maths, kept apart from the screens so they can be tested.

export const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
const sum = (list) => list.reduce((a, b) => a + b, 0)
const pct = (hits, total) => (total ? Math.round((100 * hits) / total) : null)

export const formatToPar = (n) => (n == null ? '–' : n === 0 ? 'E' : n > 0 ? `+${n}` : `${n}`)

export function scoreName(strokes, par) {
  if (strokes === 1) return 'Ace'
  const names = { '-3': 'Albatross', '-2': 'Eagle', '-1': 'Birdie', 0: 'Par', 1: 'Bogey', 2: 'Double', 3: 'Triple' }
  return names[strokes - par] || `+${strokes - par}`
}

// A green is hit in regulation when it is reached with two putts left for par,
// so strokes and putts already say it. With no putts logged it is unknown,
// which is never counted as a miss.
export function greenHit(score, par) {
  if (!score || score.putts == null) return null
  return score.strokes - score.putts <= par - 2
}

// A round keeps its own copy of the holes, so changing a course later never
// changes a round already played. scores[i] is null until that hole is entered.
export function summarize(round, from = 0, to = round.holes.length) {
  const played = []
  for (let i = from; i < to; i++) {
    if (round.scores[i]) played.push({ ...round.scores[i], par: round.holes[i].par })
  }
  const putted = played.filter((h) => h.putts != null)
  const fairways = played.filter((h) => h.par > 3 && h.fairway != null)
  const strokes = sum(played.map((h) => h.strokes))
  return {
    holes: played.length,
    strokes,
    toPar: played.length ? strokes - sum(played.map((h) => h.par)) : null,
    putts: putted.length ? sum(putted.map((h) => h.putts)) : null,
    puttHoles: putted.length,
    greens: putted.filter((h) => greenHit(h, h.par)).length,
    greenHoles: putted.length,
    fairways: fairways.filter((h) => h.fairway).length,
    fairwayHoles: fairways.length,
  }
}

export const firstOpenHole = (round) => round.scores.findIndex((s) => !s)
export const isFull = (round) => firstOpenHole(round) === -1

export function newestFirst(rounds) {
  return [...rounds].sort((a, b) => b.startedAt.localeCompare(a.startedAt))
}

const mean = (list, places = 1) => (list.length ? Number((sum(list) / list.length).toFixed(places)) : null)

// Extra things a player can choose to log on each hole. All start turned off.
export const TRACKERS = [
  ['direction', 'Missed fairways', 'Which side you missed on'],
  ['club', 'Club off the tee', 'Which club finds the most fairways'],
  ['firstPutt', 'First putt length', 'How often you make it, and three-putt, from each distance'],
  ['sand', 'Greenside bunkers', 'How often you get up and down from sand'],
  ['penalties', 'Penalty strokes', 'What water and lost balls cost you'],
]
export const CLUBS = ['Driver', 'Wood', 'Hybrid', 'Iron']
export const PUTT_LENGTHS = ['0-5', '6-10', '11-20', '21-40', '41+']

// The World Handicap System's table: how many of the last 20 differentials
// count, and what is taken off when there are only a few.
function handicapRule(n) {
  if (n < 3) return null
  if (n === 3) return [1, 2]
  if (n === 4) return [1, 1]
  if (n === 5) return [1, 0]
  if (n === 6) return [2, 1]
  if (n <= 8) return [2, 0]
  if (n <= 11) return [3, 0]
  if (n <= 14) return [4, 0]
  if (n <= 16) return [5, 0]
  if (n <= 18) return [6, 0]
  return [n - 12, 0]
}

// An estimate: official ones cap each hole by the player's handicap and adjust
// for conditions. Here a hole counts as par plus 5 at most.
export function handicap(rounds) {
  const rated = newestFirst(rounds).filter((r) => r.completedAt && r.holes.length === 18 && isFull(r) && r.rating && r.slope).slice(0, 20)
  const rule = handicapRule(rated.length)
  if (!rule) return { rated: rated.length, index: null }
  const [count, less] = rule
  const differentials = rated.map((r) => {
    const score = sum(r.scores.map((s, i) => Math.min(s.strokes, r.holes[i].par + 5)))
    return Math.round((10 * 113 * (score - r.rating)) / r.slope) / 10
  })
  const best = differentials.sort((a, b) => a - b).slice(0, count)
  return { rated: rated.length, index: Math.min(54, Math.round(10 * (sum(best) / count - less)) / 10) }
}

export function playerStats(rounds) {
  const done = newestFirst(rounds).filter((r) => r.completedAt && r.scores.some(Boolean))
  const totals = done.map((r) => summarize(r))
  const add = (key) => sum(totals.map((t) => t[key] || 0))
  const full = (count) => done.map((r, i) => [r, totals[i]]).filter(([r]) => r.holes.length === count && isFull(r))

  // Only full rounds have a score worth averaging, and 9 and 18 holes are
  // different scores. Rounds ended early still count in the hole-by-hole stats.
  const scoring = (count) => {
    const played = full(count)
    if (!played.length) return null
    return {
      rounds: played.length,
      average: mean(played.map(([, t]) => t.strokes)),
      averageToPar: mean(played.map(([, t]) => t.toPar)),
      best: Math.min(...played.map(([, t]) => t.strokes)),
    }
  }

  const holes = done.flatMap((r) => r.scores.flatMap((s, i) => (s ? [{ ...s, par: r.holes[i].par, green: greenHit(s, r.holes[i].par) }] : [])))
  const count = (test) => holes.filter((h) => test(h.strokes - h.par)).length
  const share = (list, test) => (list.length ? { pct: pct(list.filter(test).length, list.length), of: list.length } : null)
  const missedGreens = holes.filter((h) => h.green === false)
  const putted = holes.filter((h) => h.putts != null)
  const tees = holes.filter((h) => h.par > 3 && h.fairway != null)
  const directions = tees.filter((h) => h.fairway || h.miss)
  // A blank means none, in any round where penalties were logged at all.
  const penalties = done.filter((r) => r.scores.some((s) => s?.penalties != null)).flatMap((r) => r.scores.filter(Boolean).map((s) => s.penalties || 0))
  const eighteens = full(18).map(([r]) => r)
  const trendOf = eighteens.length >= 2 || full(9).length < 2 ? 18 : 9

  return {
    rounds: done.length,
    eighteen: scoring(18),
    nine: scoring(9),
    front: mean(eighteens.map((r) => summarize(r, 0, 9).toPar)),
    back: mean(eighteens.map((r) => summarize(r, 9, 18).toPar)),
    trend: { holes: trendOf, rounds: full(trendOf).slice(0, 20).reverse().map(([r, t]) => ({ id: r.id, course: r.courseName, at: r.startedAt, strokes: t.strokes, toPar: t.toPar })) },
    greensPct: pct(add('greens'), add('greenHoles')),
    fairwaysPct: pct(add('fairways'), add('fairwayHoles')),
    puttsPer18: add('puttHoles') ? Math.round((180 * add('putts')) / add('puttHoles')) / 10 : null,
    threePutts: putted.length ? Math.round((180 * putted.filter((h) => h.putts >= 3).length) / putted.length) / 10 : null,
    scrambling: share(missedGreens, (h) => h.strokes <= h.par),
    holes: holes.length,
    mix: [
      ['Eagles or better', count((d) => d <= -2)],
      ['Birdies', count((d) => d === -1)],
      ['Pars', count((d) => d === 0)],
      ['Bogeys', count((d) => d === 1)],
      ['Doubles or worse', count((d) => d >= 2)],
    ],
    byPar: [3, 4, 5].flatMap((par) => {
      const at = holes.filter((h) => h.par === par).map((h) => h.strokes)
      return at.length ? [{ par, average: (sum(at) / at.length).toFixed(2) }] : []
    }),
    direction: directions.some((h) => h.miss)
      ? [['Left', (h) => h.miss === 'left'], ['Fairway', (h) => h.fairway], ['Right', (h) => h.miss === 'right']].map(([label, test]) => [label, share(directions, test).pct])
      : null,
    clubs: CLUBS.flatMap((club) => {
      const hit = share(tees.filter((h) => h.club === club), (h) => h.fairway)
      return hit ? [{ club, ...hit }] : []
    }),
    firstPutts: PUTT_LENGTHS.flatMap((length) => {
      const from = putted.filter((h) => h.firstPutt === length && h.putts > 0)
      return from.length ? [{ length, of: from.length, made: pct(from.filter((h) => h.putts === 1).length, from.length), three: pct(from.filter((h) => h.putts >= 3).length, from.length) }] : []
    }),
    sand: share(holes.filter((h) => h.sand != null), (h) => h.sand),
    penalties: penalties.length ? Math.round((180 * sum(penalties)) / penalties.length) / 10 : null,
  }
}

const isLadder = (combine) => combine.scoring_type === 'ladder_completions'

// One entry per shot, grouped the way the combine is played.
export function combineShots(combine) {
  if (isLadder(combine)) {
    return combine.groups.flatMap((g) => range(1, combine.sub_attempts_per_group).map((n) => `${g.label}, putt ${n}`))
  }
  return combine.attempt_labels || range(1, combine.attempts).map((n) => `Shot ${n}`)
}

export function combinePoints(combine, results) {
  if (isLadder(combine)) {
    const per = combine.sub_attempts_per_group
    return combine.groups.filter((_, g) => {
      const putts = results.slice(g * per, (g + 1) * per)
      return putts.length === per && putts.every((r) => r === 'make')
    }).length
  }
  const points = Object.fromEntries(combine.results.map((r) => [r.code, r.points]))
  return sum(results.map((r) => points[r] || 0))
}

export const combineUnit = (combine) => (isLadder(combine) ? 'completed' : 'points')
