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

export function playerStats(rounds) {
  const done = newestFirst(rounds).filter((r) => r.completedAt && r.scores.some(Boolean))
  const totals = done.map((r) => summarize(r))
  const add = (key) => sum(totals.map((t) => t[key] || 0))

  // Only full rounds have a score worth averaging, and 9 and 18 holes are
  // different scores. Rounds ended early still count in the hole-by-hole stats.
  const scoring = (count) => {
    const full = done.map((r, i) => [r, totals[i]]).filter(([r]) => r.holes.length === count && isFull(r))
    if (!full.length) return null
    const strokes = full.map(([, t]) => t.strokes)
    const toPar = full.map(([, t]) => t.toPar)
    return {
      rounds: full.length,
      average: Math.round((10 * sum(strokes)) / full.length) / 10,
      averageToPar: Math.round((10 * sum(toPar)) / full.length) / 10,
      best: Math.min(...strokes),
    }
  }

  const holes = done.flatMap((r) => r.scores.flatMap((s, i) => (s ? [{ strokes: s.strokes, par: r.holes[i].par }] : [])))
  const count = (test) => holes.filter((h) => test(h.strokes - h.par)).length
  const byPar = [3, 4, 5].flatMap((par) => {
    const at = holes.filter((h) => h.par === par)
    return at.length ? [{ par, holes: at.length, average: (sum(at.map((h) => h.strokes)) / at.length).toFixed(2) }] : []
  })

  return {
    rounds: done.length,
    eighteen: scoring(18),
    nine: scoring(9),
    greensPct: pct(add('greens'), add('greenHoles')),
    fairwaysPct: pct(add('fairways'), add('fairwayHoles')),
    puttsPer18: add('puttHoles') ? Math.round((180 * add('putts')) / add('puttHoles')) / 10 : null,
    holes: holes.length,
    mix: [
      ['Eagles or better', count((d) => d <= -2)],
      ['Birdies', count((d) => d === -1)],
      ['Pars', count((d) => d === 0)],
      ['Bogeys', count((d) => d === 1)],
      ['Doubles or worse', count((d) => d >= 2)],
    ],
    byPar,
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
