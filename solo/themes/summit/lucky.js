// 22 is the lucky number in this look, so holes come in sets of 22 here. A walked hole is
// roughly 0.3 miles, so they add up to marathons too.
export const LUCKY = 22
export const MARATHON = 26.2
const MILES_A_HOLE = 0.3

export function lucky(rounds) {
  const holes = rounds.reduce((total, r) => total + r.scores.filter(Boolean).length, 0)
  const sets = Math.floor(holes / LUCKY)
  const miles = holes * MILES_A_HOLE
  const marathons = Math.floor(miles / MARATHON)
  return { holes, sets, into: holes % LUCKY, left: LUCKY - (holes % LUCKY), marathons, mile: Math.round((miles - marathons * MARATHON) * 10) / 10 }
}
