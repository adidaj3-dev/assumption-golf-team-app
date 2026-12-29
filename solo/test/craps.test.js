import test from 'node:test'
import assert from 'node:assert/strict'
import { roll } from '../themes/links/craps.js'

test('dice follow the pass line: come out, make a point, win it or seven out', () => {
  assert.match(roll(3, 4).call, /winner/)
  assert.match(roll(5, 6).call, /winner/)
  assert.deepEqual(roll(1, 1), { call: 'Snake eyes, craps.', point: null })
  assert.deepEqual(roll(4, 4), { call: 'Hard eight. The point is 8.', point: 8 })
  assert.deepEqual(roll(5, 4, 8), { call: 'Center field nine. Still looking for 8.', point: 8 })
  assert.deepEqual(roll(3, 5, 8), { call: 'Easy eight, winner! Point made.', point: null })
  assert.deepEqual(roll(6, 1, 8), { call: 'Seven out. New shooter.', point: null })
  assert.deepEqual(roll(6, 5, 8).point, 8)
})
