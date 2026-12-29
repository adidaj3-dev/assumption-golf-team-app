import { useEffect, useState } from 'react'
import { getState, saveFirst, server, signIn, useStore } from '../store.js'

// The coach's own app looks after everyone: pick whose golf, notes and
// videos to see. A number means new notes.
export default function PlayerPicker() {
  const { player } = useStore()
  const [players, setPlayers] = useState([])
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    const load = () => server('players').then((a) => setPlayers(a.players)).catch(() => {})
    load()
    const timer = setInterval(() => { if (!document.hidden) load() }, 30000)
    return () => clearInterval(timer)
  }, [])

  async function pick(id) {
    setBusy(id)
    setError(null)
    try {
      await saveFirst()
      await signIn(getState().code, id)
    } catch (err) {
      setError(err.message)
      setBusy(null)
    }
  }

  return (
    <div className="picker">
      <div className="choices" role="group" aria-label="Player">
        {players.map((p) => (
          <button type="button" key={p.id} aria-pressed={p.id === (busy || player)} disabled={busy != null} onClick={() => p.id !== player && pick(p.id)}>
            {p.name.split(' ')[0] || 'New player'}{p.unread > 0 && <span className="count" aria-label={`${p.unread} new`}>{p.unread}</span>}
          </button>
        ))}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}
