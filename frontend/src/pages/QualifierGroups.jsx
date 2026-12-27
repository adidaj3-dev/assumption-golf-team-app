import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient.js'
import { colors } from '../theme.js'
import { shared } from '../ui.js'

const API_BASE = import.meta.env.VITE_API_BASE

async function authedFetch(path, options = {}) {
  const { data: sessionData } = await supabase.auth.getSession()
  const token = sessionData.session?.access_token
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...options.headers },
  })
  if (!res.ok) throw new Error(await res.text())
  const text = await res.text()
  return text ? JSON.parse(text) : null
}

const GROUP_NUMBERS = [1, 2, 3, 4]

export default function QualifierGroups({ onBack }) {
  const [roster, setRoster] = useState(null)
  const [teeTimes, setTeeTimes] = useState({ 1: '', 2: '', 3: '', 4: '' })
  const [assignments, setAssignments] = useState({}) // player_id -> group_number (or '' for unassigned)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    Promise.all([authedFetch('/team/players'), authedFetch('/qualifier/groups')])
      .then(([players, groups]) => {
        setRoster(players)
        const tt = { 1: '', 2: '', 3: '', 4: '' }
        const assign = {}
        for (const g of groups) {
          tt[g.group_number] = g.tee_time || ''
          for (const m of g.members) assign[m.id] = g.group_number
        }
        setTeeTimes(tt)
        setAssignments(assign)
      })
      .catch((err) => setError(err.message))
  }, [])

  function setGroupFor(playerId, groupNumber) {
    setSaved(false)
    setAssignments({ ...assignments, [playerId]: groupNumber })
  }

  async function save() {
    setSaving(true)
    setError(null)
    setSaved(false)
    try {
      const groups = GROUP_NUMBERS.map((n) => ({
        group_number: n,
        tee_time: teeTimes[n] || null,
        player_ids: Object.entries(assignments)
          .filter(([, g]) => Number(g) === n)
          .map(([pid]) => pid),
      }))
      await authedFetch('/qualifier/groups', { method: 'PUT', body: JSON.stringify({ groups }) })
      setSaved(true)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div style={styles.page}>
      <button style={styles.linkBtn} onClick={onBack}>← Back</button>
      <h2>Qualifier Groups</h2>
      <p style={styles.subtitleText}>
        Set this week's 4 tee-time groups from the roster. Inside each group (alphabetical order,
        wrapping around) every player keeps the next player's official score, while the previous
        player keeps theirs — and each also keeps their own copy. Groups need at least 2 players.
      </p>

      {!roster ? (
        <p>Loading…</p>
      ) : (
        <>
          <div style={styles.teeTimeGrid}>
            {GROUP_NUMBERS.map((n) => (
              <div key={n} style={styles.teeTimeBox}>
                <label style={styles.label}>Group {n} tee time</label>
                <input
                  style={styles.input}
                  placeholder="e.g. 8:10 AM"
                  value={teeTimes[n]}
                  onChange={(e) => { setSaved(false); setTeeTimes({ ...teeTimes, [n]: e.target.value }) }}
                />
              </div>
            ))}
          </div>

          <h3 style={styles.sectionTitle}>Roster</h3>
          {roster.map((p) => (
            <div key={p.id} style={styles.rosterRow}>
              <span style={styles.rosterName}>{p.full_name}</span>
              <select
                style={styles.select}
                value={assignments[p.id] ?? ''}
                onChange={(e) => setGroupFor(p.id, e.target.value ? Number(e.target.value) : '')}
              >
                <option value="">Unassigned</option>
                {GROUP_NUMBERS.map((n) => (
                  <option key={n} value={n}>Group {n}</option>
                ))}
              </select>
            </div>
          ))}

          {error && <p style={styles.error}>{error}</p>}
          {saved && <p style={styles.success}>Saved — groups are live for everyone.</p>}

          <button style={styles.button} onClick={save} disabled={saving}>
            {saving ? 'Saving…' : 'Save Groups'}
          </button>
        </>
      )}
    </div>
  )
}

const styles = {
  page: shared.page,
  subtitleText: shared.lead,
  teeTimeGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginTop: '1rem' },
  teeTimeBox: {},
  label: shared.label,
  input: shared.input,
  sectionTitle: shared.sectionTitle,
  rosterRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '0.75rem',
    padding: '0.6rem 0',
    borderBottom: `1px solid ${colors.grayLight}`,
  },
  rosterName: shared.rowTitle,
  select: { ...shared.input, width: 'auto', minHeight: 44, marginTop: 0 },
  button: shared.primary,
  linkBtn: shared.back,
  error: shared.error,
  success: shared.success,
}
