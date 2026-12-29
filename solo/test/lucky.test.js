import test from 'node:test'
import assert from 'node:assert/strict'
import { lucky } from '../themes/summit/lucky.js'

const round = (played, of = 18) => ({ scores: Array.from({ length: of }, (_, i) => (i < played ? { strokes: 4 } : null)) })

test('holes are counted in sets of 22, and open holes do not count', () => {
  const none = lucky([])
  assert.deepEqual([none.holes, none.sets, none.into, none.left], [0, 0, 0, 22])
  const some = lucky([round(18), round(9)])
  assert.deepEqual([some.holes, some.sets, some.into, some.left], [27, 1, 5, 17])
  assert.equal(lucky([round(18), round(4)]).into, 0)
})

test('walked holes add up to marathons', () => {
  assert.equal(lucky([round(18)]).mile, 5.4)
  const five = lucky(Array.from({ length: 5 }, () => round(18))) // 27 miles
  assert.deepEqual([five.marathons, five.mile], [1, 0.8])
})
