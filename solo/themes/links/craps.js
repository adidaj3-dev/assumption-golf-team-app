// The stickman's calls, and a pass-line bet played out across taps.
const NAMES = { 2: 'Snake eyes', 3: 'Ace deuce', 4: 'Easy four', 5: 'Fever five', 6: 'Easy six', 8: 'Easy eight', 9: 'Center field nine', 10: 'Easy ten', 11: 'Yo-leven', 12: 'Boxcars' }
const HARD = { 4: 'Hard four', 6: 'Hard six', 8: 'Hard eight', 10: 'Hard ten' }

export function roll(a, b, point = null) {
  const total = a + b
  const name = (a === b && HARD[total]) || NAMES[total]
  if (point == null) {
    if (total === 7) return { call: 'Seven, front line winner!', point: null }
    if (total === 11) return { call: 'Yo-leven, winner!', point: null }
    if ([2, 3, 12].includes(total)) return { call: `${name}, craps.`, point: null }
    return { call: `${name}. The point is ${total}.`, point: total }
  }
  if (total === 7) return { call: 'Seven out. New shooter.', point: null }
  if (total === point) return { call: `${name}, winner! Point made.`, point: null }
  return { call: `${name}. Still looking for ${point}.`, point }
}
