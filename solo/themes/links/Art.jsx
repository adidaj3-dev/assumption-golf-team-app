import { useState } from 'react'
import { roll } from './craps.js'

// Pips on a 3 x 3 grid, and how to turn the cube so a number faces you.
const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] }
const TURN = { 1: [0, 0], 2: [-90, 0], 3: [0, -90], 4: [0, 90], 5: [90, 0], 6: [0, 180] }
const die = () => 1 + (crypto.getRandomValues(new Uint32Array(1))[0] % 6)

function Die({ value, spins, tilt }) {
  const [x, y] = TURN[value]
  return (
    <span className="die" style={{ '--tilt': `${tilt}deg` }}>
      <span className="cube" style={{ transform: `rotateX(${x + 360 * spins}deg) rotateY(${y + 360 * spins}deg)` }}>
        {Object.entries(PIPS).map(([n, pips]) => <i key={n} className={`face f${n}`}>{pips.map((p) => <b key={p} style={{ gridArea: `${Math.floor(p / 3) + 1} / ${(p % 3) + 1}` }} />)}</i>)}
      </span>
    </span>
  )
}

// The Strip, a ball floating over a top hat, and a pair of dice that roll.
export default function Art() {
  const [{ a, b, spins, point, call }, setTable] = useState({ a: 5, b: 6, spins: 0, point: null, call: '' })
  function throwDice() {
    const [x, y] = [die(), die()]
    setTable({ a: x, b: y, spins: spins + 1, ...roll(x, y, point) })
  }
  return (
    <div className="art">
      <img src="/show.webp" alt="" width="1104" height="1000" />
      <button type="button" className="dice" onClick={throwDice} aria-label="Roll the dice"><Die value={a} spins={spins} tilt={-9} /><Die value={b} spins={spins} tilt={12} /></button>
      <p className="call" role="status">{call && <span key={spins}>{call}</span>}</p>
    </div>
  )
}
