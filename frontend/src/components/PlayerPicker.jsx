import { useEffect, useId, useRef, useState } from 'react'

// One button with the chosen player's name. It opens a list you can search by typing.
export default function PlayerPicker({ players, value, onChange, me, label = 'Player' }) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [at, setAt] = useState(0) // the row the arrow keys are on
  const box = useRef(null)
  const button = useRef(null)
  const id = useId()

  const name = (p) => `${p.full_name}${p.id === me ? ' (me)' : ''}`
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const found = [...players]
    .sort((a, b) => (b.id === me) - (a.id === me))
    .filter((p) => words.every((w) => p.full_name.toLowerCase().includes(w)))
  const chosen = players.find((p) => p.id === value)

  useEffect(() => {
    if (!open) return undefined
    const close = (e) => { if (!box.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  useEffect(() => { if (open) document.getElementById(`${id}-${at}`)?.scrollIntoView({ block: 'nearest' }) }, [open, at, id])

  function show() {
    setSearch('')
    setAt(0)
    setOpen(!open)
  }
  function pick(p) {
    setOpen(false)
    button.current?.focus()
    onChange(p.id)
  }
  function onKeyDown(e) {
    if (e.key === 'ArrowDown') setAt(Math.min(at + 1, found.length - 1))
    else if (e.key === 'ArrowUp') setAt(Math.max(at - 1, 0))
    else if (e.key === 'Enter') { if (found[at]) pick(found[at]) }
    else if (e.key === 'Escape') { setOpen(false); button.current?.focus() }
    else {
      if (e.key === 'Tab') setOpen(false)
      return
    }
    e.preventDefault()
  }

  return (
    <div className="picker" ref={box}>
      <button type="button" ref={button} className="picker-button" aria-haspopup="listbox" aria-expanded={open} onClick={show}>
        <span><small>{label}</small>{chosen ? name(chosen) : 'Choose a player'}</span>
      </button>
      {open && (
        <div className="picker-menu">
          <input
            autoFocus type="search" role="combobox" aria-label="Search for a player" placeholder="Search by name" autoComplete="off"
            aria-expanded="true" aria-controls={id} aria-activedescendant={found[at] ? `${id}-${at}` : undefined}
            value={search} onChange={(e) => { setSearch(e.target.value); setAt(0) }} onKeyDown={onKeyDown}
          />
          <ul id={id} role="listbox" aria-label={label}>
            {found.map((p, i) => (
              <li key={p.id} id={`${id}-${i}`} role="option" aria-selected={p.id === value} className={i === at ? 'at' : ''} onClick={() => pick(p)}>
                {name(p)}{p.team && <small>{p.team === 'women' ? 'Women' : 'Men'}</small>}
              </li>
            ))}
          </ul>
          {found.length === 0 && <p className="soft">No player by that name.</p>}
        </div>
      )}
    </div>
  )
}
