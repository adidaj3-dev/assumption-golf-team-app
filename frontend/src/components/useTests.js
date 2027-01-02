import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api.js'

// All the tests and sets, the team, and the results of whoever is picked.
// A player starts as themselves. The coach picks someone first.
// `start` opens on someone else.
export function useTests(player, onTeam, start) {
  const [program, setProgram] = useState(null)
  const [players, setPlayers] = useState([])
  const [who, setWho] = useState(start || (player.role === 'coach' ? null : player.id))
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState(null)
  const wanted = useRef(who)

  const reload = useCallback(async () => {
    const id = wanted.current
    if (!id) return
    try {
      const found = await api(`/program/players/${id}`)
      if (wanted.current === id) setProgress(found)
    } catch (err) {
      if (wanted.current === id) setError(err.message)
    }
  }, [])
  const load = useCallback(() => {
    setError(null)
    api('/program').then(setProgram).catch((err) => setError(err.message))
    api('/team/players').then(setPlayers).catch((err) => setError(err.message))
    reload()
  }, [reload])

  useEffect(load, [load])
  useEffect(() => { if (progress?.team) onTeam?.(progress.team) }, [progress?.team, onTeam])

  function pick(id) {
    wanted.current = id
    setWho(id)
    setProgress(null)
    reload()
  }
  return { program, setProgram, players, who, pick, progress, error, reload, retry: load }
}
