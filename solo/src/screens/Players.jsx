import { formatIndex, parseIndex } from '../handicap.js'
import { newId } from '../store.js'

// People typed in for one round or match: a name, a handicap and a tee.
export const addPlayer = (tee, more = {}) => ({ key: newId(), name: '', handicap: '', tee, ...more })
export const handicapText = (index) => (index == null ? '' : formatIndex(index))

// The player as it will be saved, or null while something is missing. A blank
// handicap is allowed, and plays at even.
export function ready(p) {
  const blank = !p.handicap.trim()
  const index = blank ? null : parseIndex(p.handicap)
  return p.name.trim() && (blank || index != null) ? { ...p, name: p.name.trim(), index } : null
}

const yards = (tee) => tee.holes.reduce((t, h) => t + (h.yards || 0), 0)

export function TeePick({ label, tees, value, onChange }) {
  if (tees.length < 2) return null
  return (
    <label>{label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {tees.map((t) => <option key={t.name} value={t.name}>{[t.name, yards(t) && `${yards(t).toLocaleString()} yards`, t.rating && t.slope && `${t.rating}/${t.slope}`].filter(Boolean).join(', ')}</option>)}
      </select>
    </label>
  )
}

export function PlayerFields({ player, tees, label, fixed, onChange, onRemove }) {
  const set = (change) => onChange({ ...player, ...change })
  const bad = player.handicap.trim() && parseIndex(player.handicap) == null
  return (
    <fieldset className="player">
      <legend>{fixed ? player.name : label}</legend>
      {onRemove && <button type="button" className="text" onClick={onRemove} aria-label={`Remove ${player.name || label}`}>Remove</button>}
      <div className={fixed ? '' : 'name-handicap'}>
        {!fixed && <label>Name<input value={player.name} onChange={(e) => set({ name: e.target.value })} maxLength={24} autoComplete="off" /></label>}
        <label>Handicap<input value={player.handicap} onChange={(e) => set({ handicap: e.target.value })} inputMode="text" maxLength={5} placeholder="14.2" autoComplete="off" aria-invalid={Boolean(bad)} /></label>
      </div>
      {bad && <p className="error">Use a number up to 54, like 14.2, or +1.5 for better than scratch.</p>}
      <TeePick label="Tees" tees={tees} value={player.tee} onChange={(tee) => set({ tee })} />
    </fieldset>
  )
}
