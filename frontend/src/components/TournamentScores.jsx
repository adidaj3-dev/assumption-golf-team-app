import { useEffect, useState } from 'react'
import { colors } from '../theme.js'
import { api } from '../api.js'
import { formatDateRange, formatToPar, send } from '../scheduleApi.js'
import { Field, FormActions, ui } from './scheduleUi.jsx'

const MAX_ROUNDS = 4

// Coach-only: every player's rounds in one tournament, to check what was
// filled in from the recap, fix it, or type it in. Saving replaces the lot.
export default function TournamentScores({ tournament, onSaved, onCancel }) {
  const [par, setPar] = useState('')
  const [players, setPlayers] = useState(null) // [{ player_id, name, rounds: ['72', ''] }]
  const [roundCount, setRoundCount] = useState(2)
  const [notes, setNotes] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const path = `/schedule/tournaments/${tournament.id}/scores`

  function show(sheet, fallbackRounds) {
    const most = Math.max(...sheet.players.map((p) => p.rounds.length), 0)
    setRoundCount(most || fallbackRounds)
    setPar(sheet.course_par ?? '')
    setNotes(sheet.notes)
    setPlayers(sheet.players.map((p) => ({ ...p, rounds: p.rounds.map((r) => (r == null ? '' : String(r))) })))
  }

  useEffect(() => {
    api(path)
      .then((sheet) => show(sheet, tournament.start_date === tournament.end_date ? 1 : 2))
      .catch((err) => setError(err.message))
  }, [path])

  async function readRecap() {
    setBusy(true)
    setError(null)
    try {
      show(await api(`${path}?from_recap=true`), roundCount)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const setRound = (id, i) => (e) => {
    const { value } = e.target
    setPlayers(players.map((p) => {
      if (p.player_id !== id) return p
      const rounds = Array.from({ length: Math.max(p.rounds.length, i + 1) }, (_, n) => p.rounds[n] ?? '')
      rounds[i] = value
      return { ...p, rounds }
    }))
  }

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await send('PUT', path, {
        course_par: Number(par),
        players: players
          .filter((p) => p.rounds.some(Boolean))
          .map((p) => ({ player_id: p.player_id, rounds: p.rounds.map((r) => (r ? Number(r) : null)) })),
      })
      onSaved()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  const total = (p) => {
    const played = p.rounds.filter(Boolean).map(Number)
    if (!played.length) return ''
    const sum = played.reduce((a, b) => a + b, 0)
    return par ? `${sum} (${formatToPar(sum - Number(par) * played.length)})` : sum
  }

  const columns = Array.from({ length: roundCount }, (_, i) => i)
  const grid = { ...styles.row, gridTemplateColumns: `minmax(0, 1fr) repeat(${roundCount}, 3.2rem)` }

  return (
    <form style={ui.page} onSubmit={submit}>
      <h2 style={{ margin: '0.25rem 0' }}>Player scores</h2>
      <p style={ui.muted}>{tournament.name} · {formatDateRange(tournament.start_date, tournament.end_date)}</p>
      <p style={ui.muted}>These count in each player's stats and rankings. Leave a round blank if it wasn't played or finished.</p>
      {tournament.recap_url && (
        <button type="button" style={{ ...ui.secondaryBtn, width: '100%' }} disabled={busy || !players} onClick={readRecap}>
          Fill in from the school's recap
        </button>
      )}
      {notes.map((n) => <p key={n} style={styles.note}>{n}</p>)}
      {!players && !error && <p style={ui.muted}>Loading…</p>}
      {players && (
        <>
          <Field label="Course par">
            <input style={ui.input} type="number" inputMode="numeric" min="54" max="80" required value={par} onChange={(e) => setPar(e.target.value)} />
          </Field>
          <div style={{ ...grid, ...styles.head }} aria-hidden="true">
            <span>Player</span>
            {columns.map((i) => <span key={i} style={styles.center}>R{i + 1}</span>)}
          </div>
          {players.map((p) => (
            <div key={p.player_id} style={grid}>
              <span>
                <span style={{ display: 'block', fontWeight: 600 }}>{p.name}</span>
                <span style={styles.total}>{total(p)}</span>
              </span>
              {columns.map((i) => (
                <input
                  key={i} style={styles.score} type="number" inputMode="numeric" min="50" max="200"
                  aria-label={`${p.name}, round ${i + 1}`} value={p.rounds[i] ?? ''} onChange={setRound(p.player_id, i)}
                />
              ))}
            </div>
          ))}
          {roundCount < MAX_ROUNDS && (
            <button type="button" style={ui.linkBtn} onClick={() => setRoundCount(roundCount + 1)}>Add a round</button>
          )}
        </>
      )}
      {error && <p style={ui.error} role="alert">{error}</p>}
      <FormActions saving={busy || !players} saveLabel="Save scores" onCancel={onCancel} />
    </form>
  )
}

const styles = {
  row: { display: 'grid', gap: '0.4rem', alignItems: 'center', padding: '0.4rem 0', borderBottom: `1px solid ${colors.grayLight}` },
  head: { marginTop: '1rem', color: colors.textMuted, fontSize: '0.85rem', fontWeight: 600 },
  center: { textAlign: 'center' },
  score: { ...ui.input, padding: '0.5rem 0.2rem', textAlign: 'center', appearance: 'textfield' },
  total: { color: colors.textMuted, fontSize: '0.88rem', fontVariantNumeric: 'tabular-nums' },
  note: { margin: '0.5rem 0', padding: '0.6rem 0.9rem', background: colors.grayLight, borderRadius: '0.6rem' },
}
