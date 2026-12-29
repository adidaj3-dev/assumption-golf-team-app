// Match formats and scoring, kept apart from the screens so they can be tested.
// They follow the team app's tournaments, with handicaps added.
import { formatToPar } from './golf.js'
import { courseHandicap, strokesFor, whole } from './handicap.js'

// ball: one per player, or shared by a side. sides: how many are allowed.
export const FORMATS = [
  { id: 'stroke', name: 'Stroke play', about: 'Lowest total wins.', allowance: 100 },
  { id: 'match', name: 'Match play', about: 'Two sides. Win the most holes; the best ball of each side counts.', sides: [2, 2], versus: true, allowance: 100, teamAllowance: 90 },
  { id: 'best_ball', name: 'Best ball', about: 'Teams. The lowest score on each hole counts.', sides: [2, 4], allowance: 85 },
  { id: 'stableford', name: 'Stableford', about: 'Points on every hole: 1 for bogey, 2 for par, 3 for birdie, 5 for eagle, 6 beyond that.', allowance: 100 },
  { id: 'skins', name: 'Skins', about: 'Win a hole outright to take the skin. Ties carry over to the next hole.', allowance: 100 },
  { id: 'wolf', name: 'Wolf', about: 'Players take turns as the wolf, who picks a partner or goes alone for 4 points.', players: [3, 5], allowance: 100 },
  { id: 'team_stroke', name: 'Team stroke play', about: 'Teams. Every score on the team is added up.', sides: [2, 4], allowance: 100 },
  { id: 'scramble_2', name: '2-person scramble', about: 'Everyone hits, the team plays the best shot. One score per team.', sides: [2, 4], size: 2, shared: [0.35, 0.15] },
  { id: 'scramble_4', name: '4-person scramble', about: 'Everyone hits, the team plays the best shot. One score per team.', sides: [2, 2], size: 4, shared: [0.25, 0.2, 0.15, 0.1] },
  { id: 'alt_shot', name: 'Alternate shot', about: 'Partners take turns hitting one ball.', sides: [2, 4], size: 2, shared: [0.5, 0.5] },
  { id: 'chapman', name: 'Chapman', about: 'Partners both drive, swap for the second shot, then play one ball.', sides: [2, 4], size: 2, shared: [0.6, 0.4] },
  { id: 'shamble', name: 'Shamble', about: 'Teams play from the best drive, then everyone plays their own ball in. Best score counts.', sides: [2, 4], allowance: 85 },
  { id: 'cup', name: 'Six-hole cup', about: 'Two sides. Each set of six holes is its own match worth 3 points.', sides: [2, 2], versus: true, eighteen: true, allowance: 100, teamAllowance: 90 },
]
export const formatOf = (id) => FORMATS.find((f) => f.id === id)
export const MAX_PLAYERS = 8

export const allowanceFor = (format, sides) => (format.teamAllowance && sides.some((s) => s.members.length > 1) ? format.teamAllowance : format.allowance ?? null)

// A reason the setup cannot start yet, or null.
export function setupProblem({ format: id, players, sides, holes }) {
  const f = formatOf(id)
  if (players.length < 2) return 'Add at least one more player.'
  if (f.players && (players.length < f.players[0] || players.length > f.players[1])) return `${f.name} needs ${f.players[0]} to ${f.players[1]} players.`
  if (f.eighteen && holes !== 18) return `${f.name} needs 18 holes.`
  if (f.sides) {
    const used = sides.filter((s) => s.members.length)
    if (used.length < f.sides[0] || used.length > f.sides[1]) return f.sides[0] === f.sides[1] ? `${f.name} needs two sides.` : `${f.name} needs ${f.sides[0]} to ${f.sides[1]} teams.`
    if (f.size && used.some((s) => s.members.length !== f.size)) return `Every team needs ${f.size} players for this format.`
  }
  return null
}

const firstName = (name) => name.split(' ')[0]
export const listNames = (names) => (names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

// "Sam wins", but "Sam and Riley win".
const verb = (name, one, many) => `${name} ${name.includes(' and ') ? many : one}`

// Everyone who has a line of scores: each player, or each side sharing a ball.
export function slotsOf(match) {
  const f = formatOf(match.format)
  if (f.shared) {
    return match.sides.map((side) => {
      const members = side.members.map((k) => match.players.find((p) => p.key === k))
      const low = members.map((p) => courseHandicap(p.index, p.tee) ?? 0).sort((a, b) => a - b)
      const strokes = whole(low.reduce((t, c, i) => t + c * f.shared[i], 0))
      return { key: side.key, name: side.name, members, tee: members[0].tee, strokes, given: strokesFor(members[0].tee.holes, strokes) }
    })
  }
  const full = match.players.map((p) => ({ key: p.key, name: p.name, members: [p], tee: p.tee, strokes: whole((courseHandicap(p.index, p.tee) ?? 0) * (match.allowance ?? 100) / 100) }))
  // Head to head, the lowest handicap plays at zero and the rest get the difference.
  const low = f.versus || f.id === 'wolf' ? Math.min(...full.map((s) => s.strokes)) : 0
  return full.map((s) => ({ ...s, strokes: s.strokes - low, given: strokesFor(s.tee.holes, s.strokes - low) }))
}

const stableford = (over) => (over >= 2 ? 0 : over === 1 ? 1 : over === 0 ? 2 : over === -1 ? 3 : over === -2 ? 5 : 6)
const rank = (rows, better) => [...rows].sort((a, b) => (a.value == null) - (b.value == null) || (better === 'high' ? b.value - a.value : a.value - b.value))

// scores is { slot: { hole: { strokes } } }, holes counted from 0. Net or gross
// decides the order; both are always worked out.
export function leaderboard(match, scores) {
  const f = formatOf(match.format)
  const net = match.basis === 'net'
  const slots = slotsOf(match).map((s) => {
    const holes = s.tee.holes.map((h, i) => {
      const strokes = scores[s.key]?.[i]?.strokes
      return strokes ? { gross: strokes, net: strokes - s.given[i], par: h.par } : null
    })
    const done = holes.filter(Boolean)
    const add = (key) => done.reduce((t, h) => t + h[key], 0)
    const line = { gross: done.length ? add('gross') : null, net: done.length ? add('net') : null, thru: done.length }
    return { ...s, holes, ...line, toPar: done.length ? line.gross - add('par') : null, netToPar: done.length ? line.net - add('par') : null }
  })
  const count = match.players[0].tee.holes.length
  const key = net ? 'net' : 'gross'
  const paired = net ? 'netToPar' : 'toPar'
  const all = slots.every((s) => s.thru === count)
  const row = (s, value, more = {}) => ({ key: s.key, name: s.name, strokes: s.strokes, gross: s.gross, net: s.net, toPar: s.toPar, netToPar: s.netToPar, thru: s.thru, value, ...more })
  const slotOf = (k) => slots.find((s) => s.key === k)
  const finish = (rows, done, unit, headline) => {
    const top = rows[0]?.value
    const winners = top == null ? [] : rows.filter((r) => r.value === top)
    const text = winners.length === 0 ? 'No scores yet'
      : winners.length === rows.length && rows.length > 1 ? 'All tied'
        : winners.length > 1 ? `${listNames(winners.map((r) => r.name))} ${done ? 'tie' : 'share the lead'}` : (done ? verb(winners[0].name, 'wins', 'win') : verb(winners[0].name, 'leads', 'lead'))
    return { rows, done, unit, winners: winners.map((r) => r.key), headline: headline || (top == null ? text : `${text} ${unit(top)}`) }
  }
  const toPar = (v) => `at ${formatToPar(v)}${net ? ' net' : ''}`

  if (f.sides && !f.shared) {
    const sides = match.sides.map((side) => {
      const members = side.members.map(slotOf)
      const best = Array.from({ length: count }, (_, i) => {
        const played = members.map((m) => m.holes[i]).filter(Boolean)
        if (!played.length) return null
        return { gross: Math.min(...played.map((h) => h.gross)), net: Math.min(...played.map((h) => h.net)), par: played[0].par, full: played.length === members.length }
      })
      return { key: side.key, name: side.name, members, best }
    })
    const people = (side) => side.members.map((m) => row(m, m[paired]))

    if (f.versus) return headToHead(f, sides, key, count, people)

    const rows = sides.map((side) => {
      if (f.id === 'team_stroke') {
        const started = side.members.filter((m) => m.thru)
        const total = (k) => (started.length ? started.reduce((t, m) => t + m[k], 0) : null)
        return { key: side.key, name: side.name, gross: total('gross'), net: total('net'), toPar: total('toPar'), netToPar: total('netToPar'), thru: Math.min(...side.members.map((m) => m.thru)), value: total(paired), people: people(side) }
      }
      // Gross and net are each side's own best ball, so they can come from different players.
      const done = side.best.filter(Boolean)
      const total = (k) => (done.length ? done.reduce((t, h) => t + h[k], 0) : null)
      const over = (k) => (done.length ? total(k) - total('par') : null)
      return { key: side.key, name: side.name, gross: total('gross'), net: total('net'), toPar: over('gross'), netToPar: over('net'), thru: done.length, value: over(key), people: people(side) }
    })
    return finish(rank(rows), all, toPar)
  }

  if (f.id === 'stableford') {
    return finish(rank(slots.map((s) => row(s, s.thru ? s.holes.filter(Boolean).reduce((t, h) => t + stableford(h[key] - h.par), 0) : null)), 'high'), all, (v) => `with ${v} point${v === 1 ? '' : 's'}`)
  }

  if (f.id === 'skins') {
    const won = Object.fromEntries(slots.map((s) => [s.key, 0]))
    const log = []
    let pot = 1
    let started = false
    for (let i = 0; i < count; i++) {
      if (!slots.every((s) => s.holes[i])) continue
      started = true
      const low = Math.min(...slots.map((s) => s.holes[i][key]))
      const best = slots.filter((s) => s.holes[i][key] === low)
      log.push({ hole: match.players[0].tee.holes[i].number, winner: best.length === 1 ? best[0].name : null, skins: pot })
      if (best.length === 1) { won[best[0].key] += pot; pot = 1 } else pot += 1
    }
    return { ...finish(rank(slots.map((s) => row(s, started ? won[s.key] : null)), 'high'), all, (v) => `with ${v} skin${v === 1 ? '' : 's'}`), log, carry: pot - 1 }
  }

  if (f.id === 'wolf') {
    const points = Object.fromEntries(slots.map((s) => [s.key, 0]))
    let started = false
    let missing = 0
    for (let i = 0; i < count; i++) {
      if (!slots.every((s) => s.holes[i])) continue
      const pick = scores.wolf?.[i]
      if (!pick) { missing += 1; continue }
      started = true
      const wolf = wolfOn(match, i).key
      const pack = pick.partner ? [wolf, pick.partner] : [wolf]
      const others = slots.map((s) => s.key).filter((k) => !pack.includes(k))
      const low = (keys) => Math.min(...keys.map((k) => slotOf(k).holes[i][key]))
      if (low(pack) < low(others)) pack.forEach((k) => { points[k] += pick.partner ? 1 : 4 })
      else if (low(others) < low(pack)) others.forEach((k) => { points[k] += 1 })
    }
    return { ...finish(rank(slots.map((s) => row(s, started ? points[s.key] : null)), 'high'), all && !missing, (v) => `with ${v} point${v === 1 ? '' : 's'}`), missing }
  }

  return finish(rank(slots.map((s) => row(s, s[paired]))), all, toPar)
}

// The wolf goes round in playing order.
export const wolfOn = (match, hole) => match.players[hole % match.players.length]

function headToHead(f, [a, b], key, count, people) {
  const holes = Array.from({ length: count }, (_, i) => {
    // Wait for everyone, so a hole is never given away and then taken back.
    if (!a.best[i]?.full || !b.best[i]?.full) return null
    return Math.sign(b.best[i][key] - a.best[i][key]) // 1 is a hole for side a
  })
  const played = holes.filter((h) => h != null)
  const rows = [a, b].map((s) => ({ key: s.key, name: s.name, people: people(s), thru: played.length }))

  if (f.id === 'cup') {
    const sets = [0, 6, 12].map((from) => {
      const six = holes.slice(from, from + 6)
      if (six.some((h) => h == null)) return null
      return Math.sign(six.reduce((t, h) => t + h, 0))
    })
    const points = (side) => sets.reduce((t, s) => t + (s == null ? 0 : s === side ? 3 : s === 0 ? 1.5 : 0), 0)
    rows[0].value = points(1)
    rows[1].value = points(-1)
    const done = sets.every((s) => s != null)
    const holesWon = played.reduce((t, h) => t + h, 0)
    const lead = Math.sign(rows[0].value - rows[1].value) || (done ? Math.sign(holesWon) : 0)
    const winner = lead > 0 ? rows[0] : lead < 0 ? rows[1] : null
    const score = `${Math.max(rows[0].value, rows[1].value)} to ${Math.min(rows[0].value, rows[1].value)}`
    const onHoles = winner && rows[0].value === rows[1].value ? ', on holes won' : ''
    return { rows: rank(rows, 'high'), done, winners: winner ? [winner.key] : rows.map((r) => r.key), sets, versus: true, unit: (v) => `${v}`, headline: !played.length ? 'No scores yet' : winner ? `${done ? verb(winner.name, 'wins', 'win') : verb(winner.name, 'leads', 'lead')} ${score}${onHoles}` : `Tied ${score}` }
  }

  let up = 0
  let thru = 0
  let closed = null
  for (const h of played) {
    up += h
    thru += 1
    if (!closed && Math.abs(up) > count - thru) closed = { up: Math.abs(up), left: count - thru }
    if (closed) break
  }
  const done = Boolean(closed) || thru === count
  const winner = up > 0 ? rows[0] : up < 0 ? rows[1] : null
  rows[0].value = up
  rows[1].value = -up
  const margin = closed && closed.left > 0 ? `${closed.up} and ${closed.left}` : `${Math.abs(up)} up`
  return {
    rows, done, versus: true, holes, winners: winner ? [winner.key] : done ? rows.map((r) => r.key) : [],
    unit: (v) => (v === 0 ? 'Tied' : v > 0 ? `${v} up` : `${-v} down`),
    headline: !thru ? 'No scores yet' : winner ? done ? `${verb(winner.name, 'wins', 'win')} ${margin}` : `${verb(winner.name, 'is', 'are')} ${Math.abs(up)} up` : done ? 'The match is tied' : 'All square',
  }
}

export const sideName = (members) => listNames(members.map((p) => firstName(p.name)))
// Formats where each player plays a whole round of their own, so it can go in
// their stats and handicap.
export const ownRound = (format) => !formatOf(format).shared && format !== 'shamble'
