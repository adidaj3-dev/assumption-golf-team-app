// Handicap maths, following the published Rules of Handicapping (2024
// revision): differentials, net double bogey, best 8 of 20, caps and
// exceptional scores. Not official: there is no playing conditions adjustment,
// and the expected score for a missing nine is the usual public approximation,
// because the exact one is not published.
const sum = (list) => list.reduce((a, b) => a + b, 0)
export const tenth = (n) => Math.round(n * 10 + 1e-7) / 10

// People write a better-than-scratch handicap as +2.1; the maths wants -2.1.
export function parseIndex(text) {
  const clean = String(text ?? '').trim().replace(',', '.')
  if (!/^[+-]?\d{1,2}(\.\d+)?$/.test(clean)) return null
  const n = tenth(clean.startsWith('+') ? -Number(clean) : Number(clean))
  return n >= -10 && n <= 54 ? n : null
}
export const formatIndex = (n) => (n == null ? '–' : n < 0 ? `+${(-n).toFixed(1)}` : n.toFixed(1))
export const formatStrokes = (n) => (n == null ? '–' : n < 0 ? `+${-n}` : `${n}`)

// ------------------------------------------------------------ tees and holes
// A course holds one entry per tee box. Courses saved before that have one.
export const teesOf = (course) => course.tees || [{ name: 'Tees', holes: course.holes, rating: course.rating, slope: course.slope }]

// The holes being played from one tee, with the rating that goes with them.
export function playedTee(tee, part = 'all') {
  const [from, to] = tee.holes.length === 9 || part === 'all' ? [0, tee.holes.length] : part === 'front' ? [0, 9] : [9, 18]
  const holes = tee.holes.map((h, i) => ({ ...h, number: i + 1 })).slice(from, to)
  let { rating = null, slope = null } = tee
  if (holes.length === 9 && rating) {
    const nine = tee.holes.length === 18 && tee[part]
    if (nine?.rating && nine.slope) ({ rating, slope } = nine)
    else if (rating > 50) rating = tenth(rating / 2) // given for 18 holes
  }
  return { name: tee.name, holes, rating, slope }
}

// 1 is the hardest hole played. With no stroke index on the card, strokes go to
// the odd holes of the front nine and the even holes of the back, as usual.
export function strokeRanks(holes) {
  const n = holes.length
  const known = holes.every((h) => h.si)
  const order = holes.map((h, i) => [known ? h.si : n === 18 ? (i < 9 ? 2 * i + 1 : 2 * (i - 9) + 2) : i + 1, i]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const ranks = Array(n)
  order.forEach(([, i], place) => { ranks[i] = place + 1 })
  return ranks
}

// Strokes received on each hole. A plus handicap gives them back, starting
// from the easiest hole.
export function strokesFor(holes, handicap) {
  const n = holes.length
  const each = Math.floor(Math.abs(handicap) / n)
  const rest = Math.abs(handicap) % n
  return strokeRanks(holes).map((rank) => (handicap >= 0 ? each + (rank <= rest ? 1 : 0) : 0 - each - (rank > n - rest ? 1 : 0)))
}

// Not rounded, because an allowance may still be applied to it.
export function courseHandicap(index, { holes, rating, slope }) {
  if (index == null) return null
  const base = holes.length === 9 ? tenth(index / 2) : index
  return rating && slope ? (base * slope) / 113 + rating - sum(holes.map((h) => h.par)) : base
}
export const whole = (n) => (n == null ? null : Math.floor(n + 0.5 + 1e-7))

// ------------------------------------------------------------ the index
// How many of the last 20 differentials count, and what comes off when there
// are only a few.
function counted(n) {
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
const expectedNine = (index) => 0.52 * index + 1.2
const YEAR = 365 * 86400000

export const canCount = (r) => Boolean(r.completedAt && [9, 18].includes(r.holes.length) && r.scores.every(Boolean) && r.rating && r.slope)

export function outdoorHandicap(rounds) {
  const played = rounds.filter(canCount).sort((a, b) => a.startedAt.localeCompare(b.startedAt))
  const posted = [] // { id, at, value, less }
  const history = []
  let index = null
  let waiting = null // a nine played before there is a handicap, until it has a partner
  let holes = 0

  function post(id, at, raw, before) {
    posted.push({ id, at, value: tenth(raw), less: 0 })
    const recent = posted.slice(-20)
    // An exceptional score pulls every recent one down with it.
    const better = before == null ? 0 : before - raw
    const less = better >= 10 ? 2 : better >= 7 ? 1 : 0
    if (less) recent.forEach((p) => { p.less += less })
    const rule = counted(recent.length)
    if (!rule) return
    const best = recent.map((p) => p.value - p.less).sort((a, b) => a - b).slice(0, rule[0])
    let next = tenth(sum(best) / rule[0] - rule[1])
    if (recent.length === 20) {
      const since = new Date(at).getTime() - YEAR
      const year = history.filter((h) => h.full && new Date(h.at).getTime() >= since).map((h) => h.index)
      const low = Math.min(...year)
      if (year.length && next - low > 3) next = tenth(Math.min(low + 5, low + 3 + (next - low - 3) / 2))
    }
    index = Math.min(54, next)
  }

  for (const r of played) {
    const before = index
    const strokes = before == null ? null : strokesFor(r.holes, whole(courseHandicap(before, r)))
    const score = sum(r.scores.map((s, i) => Math.min(s.strokes, r.holes[i].par + (strokes ? 2 + strokes[i] : 5))))
    const raw = (113 / r.slope) * (score - r.rating)
    holes += r.holes.length
    if (r.holes.length === 18) post(r.id, r.startedAt, raw, before)
    else if (before != null) post(r.id, r.startedAt, raw + expectedNine(before), before)
    else if (waiting) { post(r.id, r.startedAt, waiting.raw + raw, before); waiting = null } else waiting = { id: r.id, at: r.startedAt, raw }
    if (index != null && waiting) { post(waiting.id, waiting.at, waiting.raw + expectedNine(index), index); waiting = null }
    if (index != null) history.push({ id: r.id, at: r.startedAt, index, course: r.courseName, full: posted.length >= 20 })
  }

  const recent = posted.slice(-20)
  const rule = counted(recent.length)
  const counting = new Set(rule ? [...recent].sort((a, b) => a.value - a.less - b.value + b.less).slice(0, rule[0]).map((p) => p.id) : [])
  return { index, holes, history, posted: recent.map((p) => ({ id: p.id, at: p.at, value: tenth(p.value - p.less), counts: counting.has(p.id) })).reverse() }
}

// The number to play off: a GHIN handicap typed in, or the one worked out here.
export function playingIndex({ handicap, rounds }) {
  return handicap?.source === 'ghin' ? handicap.index ?? null : outdoorHandicap(rounds).index
}

// ------------------------------------------------------------ where shots go
export function handicapAnalysis(rounds) {
  const net = rounds.filter((r) => r.completedAt && r.courseHandicap != null)
  const holes = net.flatMap((r) => {
    const ranks = strokeRanks(r.holes)
    const given = strokesFor(r.holes, r.courseHandicap)
    return r.scores.flatMap((s, i) => (s ? [{
      ...s, par: r.holes[i].par, third: Math.ceil((3 * ranks[i]) / r.holes.length), given: given[i], net: s.strokes - given[i] - r.holes[i].par,
    }] : []))
  })
  if (!holes.length) return null
  const average = (list) => (list.length ? Math.round((100 * sum(list)) / list.length) / 100 : null)
  const per18 = (list) => (list.length ? tenth((18 * sum(list)) / list.length) : null)
  const share = (list) => (list.length ? Math.round((100 * list.filter((h) => h.net <= 0).length) / list.length) : null)
  const putted = holes.filter((h) => h.putts != null)
  const logged = net.filter((r) => r.scores.some((s) => s?.penalties != null)).flatMap((r) => r.scores.filter(Boolean))
  return {
    holes: holes.length,
    groups: [
      ...[['Hardest third', 1], ['Middle third', 2], ['Easiest third', 3]].map(([label, t]) => [label, average(holes.filter((h) => h.third === t).map((h) => h.net))]),
      ...[3, 4, 5].map((par) => [`Par ${par}s`, average(holes.filter((h) => h.par === par).map((h) => h.net))]),
    ].filter(([, v]) => v != null),
    withStroke: share(holes.filter((h) => h.given > 0)),
    withoutStroke: share(holes.filter((h) => h.given <= 0)),
    leaks: [
      ['Third putts and beyond', per18(putted.map((h) => Math.max(0, h.putts - 2)))],
      ['Penalty strokes', per18(logged.map((s) => s.penalties || 0))],
      ['Shots past net bogey', per18(holes.map((h) => Math.max(0, h.net - 1)))],
    ].filter(([, v]) => v != null),
  }
}

// The highest score at a course that would bring the worked-out index down.
export function scoreToImprove(rounds, tee) {
  const { index } = outdoorHandicap(rounds)
  if (index == null || !tee.rating || !tee.slope) return null
  const par = sum(tee.holes.map((h) => h.par))
  const at = new Date(Math.max(Date.now(), ...rounds.map((r) => new Date(r.startedAt).getTime() + 1))).toISOString()
  for (let over = 45; over >= -12; over--) {
    const given = strokesFor(tee.holes, over)
    const next = { ...tee, id: 'next', startedAt: at, completedAt: at, scores: tee.holes.map((h, i) => ({ strokes: h.par + given[i] })) }
    if (outdoorHandicap([...rounds, next]).index < index) return par + over
  }
  return null
}
