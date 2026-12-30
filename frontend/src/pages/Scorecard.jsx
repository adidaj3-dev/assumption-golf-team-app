import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient.js'
import { colors } from '../theme.js'
import { shared } from '../ui.js'
import { api } from '../api.js'
import RoundTotalsFields, { totalsForm, totalsPayload, totalsReady } from '../components/RoundTotalsFields.jsx'

const API_BASE = import.meta.env.VITE_API_BASE

async function authedFetch(path, options = {}) {
  const { data: sessionData } = await supabase.auth.getSession()
  const token = sessionData.session?.access_token
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...options.headers,
    },
  })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

// `fetcher` lets the athletic department link load a card without a sign-in.
export default function Scorecard({ roundId, onBack, editable, onDeleted, onSaved, fetcher = authedFetch }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(null) // holes array being edited, or null
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roundId])

  function load() {
    fetcher(`/rounds/${roundId}/scorecard`).then(setData).catch((err) => setError(err.message))
  }

  function startEditing() {
    setDraft(data.holes.map((h) => ({ ...h })))
    setEditing(true)
  }

  function cancelEditing() {
    setDraft(null)
    setEditing(false)
  }

  function updateDraftHole(index, field, value) {
    const next = [...draft]
    const parsed = value === '' ? null : Number(value)
    next[index] = { ...next[index], [field]: parsed }
    setDraft(next)
  }

  async function saveEdits() {
    setSaving(true)
    setError(null)
    try {
      for (let i = 0; i < draft.length; i++) {
        const original = data.holes[i]
        const edited = draft[i]
        const changed =
          edited.strokes !== original.strokes ||
          edited.putts !== original.putts ||
          edited.fairway_hit !== original.fairway_hit ||
          edited.gir !== original.gir
        if (!changed || edited.strokes === null) continue // skip untouched or blanked-out holes

        await authedFetch(`/rounds/${roundId}/holes`, {
          method: 'POST',
          body: JSON.stringify({
            hole_id: edited.hole_id,
            strokes: edited.strokes,
            putts: edited.putts,
            fairway_hit: edited.fairway_hit,
            gir: edited.gir,
          }),
        })
      }
      setEditing(false)
      setDraft(null)
      load()
      onSaved?.()
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  async function deleteRound() {
    if (!window.confirm('Delete this round permanently? This cannot be undone.')) return
    setDeleting(true)
    setError(null)
    try {
      await authedFetch(`/rounds/${roundId}`, { method: 'DELETE' })
      if (onDeleted) onDeleted()
      else onBack()
    } catch (err) {
      setError(err.message)
      setDeleting(false)
    }
  }

  if (error) {
    return (
      <div style={styles.page}>
        <p style={styles.error}>{error}</p>
        <button style={styles.linkBtn} onClick={onBack}>← Back</button>
      </div>
    )
  }
  if (!data) return <div style={styles.page}><p>Loading…</p></div>

  if (data.totals) {
    return (
      <TotalsCard
        key={roundId}
        roundId={roundId}
        data={data}
        editable={editable}
        onBack={onBack}
        onSaved={() => { load(); onSaved?.() }}
        onDelete={deleteRound}
        deleting={deleting}
      />
    )
  }

  const rows = editing ? draft : data.holes
  const played = rows.filter((h) => h.strokes !== null)
  const totalStrokes = played.reduce((s, h) => s + h.strokes, 0)
  const scoresOnly = data.round_type === 'qualifier' // no putts, fairways or greens on a qualifier
  const totalPar = played.reduce((s, h) => s + h.par, 0)

  const puttsCounted = played.filter((h) => h.putts !== null)
  const totalPutts = puttsCounted.reduce((s, h) => s + h.putts, 0)

  const fairwayAttempts = played.filter((h) => h.fairway_hit !== null)
  const fairwaysHit = fairwayAttempts.filter((h) => h.fairway_hit).length
  const fairwayPct = fairwayAttempts.length > 0 ? Math.round((100 * fairwaysHit) / fairwayAttempts.length) : null

  const girAttempts = played.filter((h) => h.gir !== null)
  const girsHit = girAttempts.filter((h) => h.gir).length
  const girPct = girAttempts.length > 0 ? Math.round((100 * girsHit) / girAttempts.length) : null

  return (
    <div style={styles.page}>
      <div style={styles.topRow}>
        <button style={styles.linkBtn} onClick={onBack}>← Back</button>
        {editable && !editing && (
          <div style={styles.topActions}>
            <button style={styles.editBtn} onClick={startEditing}>Edit scores</button>
            <button style={styles.deleteBtn} onClick={deleteRound} disabled={deleting}>
              {deleting ? 'Deleting…' : 'Delete Round'}
            </button>
          </div>
        )}
      </div>
      <h2>{data.course_name}</h2>
      <p style={styles.subtitle}>
        {new Date(data.started_at).toLocaleDateString()} · {data.completed_at ? 'Completed' : 'In progress'}
      </p>

      {editing && (
        <p style={styles.editNote}>Editing — change any value below, then Save Changes. Leaving Strokes blank skips that hole.</p>
      )}

      <div style={styles.tableWrap}>
        <table style={styles.table}>
          <thead>
            <tr>
              <th style={styles.th}>Hole</th>
              <th style={styles.th}>Par</th>
              <th style={styles.th}>HDCP</th>
              <th style={styles.th}>Yds</th>
              <th style={styles.th}>Score</th>
              {!scoresOnly && (
                <>
                  <th style={styles.th}>Putts</th>
                  <th style={styles.th}>FIR</th>
                  <th style={styles.th}>GIR</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((h, i) => (
              <tr key={h.hole_number}>
                <td style={styles.td}>{h.hole_number}</td>
                <td style={styles.td}>{h.par}</td>
                <td style={styles.td}>{h.handicap}</td>
                <td style={styles.td}>{h.yardage ?? '—'}</td>
                {editing ? (
                  <>
                    <td style={styles.td}>
                      <input
                        type="number"
                        style={styles.editInput}
                        value={h.strokes ?? ''}
                        onChange={(e) => updateDraftHole(i, 'strokes', e.target.value)}
                      />
                    </td>
                    {!scoresOnly && (
                      <>
                        <td style={styles.td}>
                          <input
                            type="number"
                            style={styles.editInput}
                            value={h.putts ?? ''}
                            onChange={(e) => updateDraftHole(i, 'putts', e.target.value)}
                          />
                        </td>
                        <td style={styles.td}>
                          {h.fairway_hit === null ? (
                            '—'
                          ) : (
                            <button
                              style={styles.toggleCell}
                              onClick={() => updateDraftHole(i, 'fairway_hit', h.fairway_hit ? 0 : 1)}
                            >
                              {h.fairway_hit ? '✓' : '✗'}
                            </button>
                          )}
                        </td>
                        <td style={styles.td}>
                          <button
                            style={styles.toggleCell}
                            onClick={() => updateDraftHole(i, 'gir', h.gir ? 0 : 1)}
                          >
                            {h.gir ? '✓' : '✗'}
                          </button>
                        </td>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <td style={{ ...styles.td, ...scoreStyle(h.strokes, h.par) }}>{h.strokes ?? '—'}</td>
                    {!scoresOnly && (
                      <>
                        <td style={styles.td}>{h.putts ?? '—'}</td>
                        <td style={styles.td}>{h.fairway_hit === null ? '—' : h.fairway_hit ? '✓' : '✗'}</td>
                        <td style={styles.td}>{h.gir === null ? '—' : h.gir ? '✓' : '✗'}</td>
                      </>
                    )}
                  </>
                )}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td style={styles.totalLabel} colSpan={4}>Total</td>
              <td style={styles.totalValue}>{totalStrokes || '—'}</td>
              <td colSpan={scoresOnly ? 1 : 3} style={styles.totalToPar}>
                {played.length > 0 ? formatToPar(totalStrokes - totalPar) : ''}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {played.length > 0 && !editing && !scoresOnly && (
        <div style={styles.summaryRow}>
          <SummaryStat label="Putts" value={puttsCounted.length > 0 ? totalPutts : '—'} />
          <SummaryStat label="Fairways" value={fairwayPct != null ? `${fairwayPct}%` : '—'} />
          <SummaryStat label="GIR" value={girPct != null ? `${girPct}%` : '—'} />
        </div>
      )}

      {editing && (
        <div style={styles.editActions}>
          <button style={styles.button} onClick={saveEdits} disabled={saving}>
            {saving ? 'Saving…' : 'Save Changes'}
          </button>
          <button style={styles.linkBtn} onClick={cancelEditing}>Cancel</button>
        </div>
      )}
    </div>
  )
}

// A round entered as totals, with no hole-by-hole card behind it.
function TotalsCard({ roundId, data, editable, onBack, onSaved, onDelete, deleting }) {
  const [form, setForm] = useState(null) // the values being edited, or null
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const t = data.totals
  const scoreOnly = data.round_type === 'qualifier'
  const made = (hit, total) => (hit == null ? '—' : total == null ? hit : `${hit}/${total}`)

  async function save() {
    setSaving(true)
    setError(null)
    try {
      await api(`/rounds/${roundId}/totals`, { method: 'PUT', body: totalsPayload(form, scoreOnly) })
      setForm(null)
      onSaved()
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div style={styles.page}>
      <div style={styles.topRow}>
        <button style={styles.linkBtn} onClick={onBack}>← Back</button>
        {editable && data.can_edit && !form && (
          <div style={styles.topActions}>
            <button style={styles.editBtn} onClick={() => setForm(totalsForm(t))}>Edit scores</button>
            <button style={styles.deleteBtn} onClick={onDelete} disabled={deleting}>
              {deleting ? 'Deleting…' : 'Delete Round'}
            </button>
          </div>
        )}
      </div>
      <h2>{data.course_name}</h2>
      <p style={styles.subtitle}>
        {new Date(data.started_at).toLocaleDateString()} · Totals only, no hole-by-hole card
      </p>

      {form ? (
        <>
          <RoundTotalsFields value={form} onChange={setForm} scoreOnly={scoreOnly} />
          {error && <p style={styles.error} role="alert">{error}</p>}
          <div style={styles.editActions}>
            <button style={styles.button} onClick={save} disabled={saving || !totalsReady(form)}>
              {saving ? 'Saving…' : 'Save Changes'}
            </button>
            <button style={{ ...styles.linkBtn, marginBottom: 0 }} onClick={() => { setForm(null); setError(null) }}>Cancel</button>
          </div>
        </>
      ) : (
        <>
          <div style={styles.summaryRow}>
            <SummaryStat label="Score" value={t.strokes} />
            <SummaryStat label="Par" value={t.course_par ?? '—'} />
            <SummaryStat label="To par" value={t.course_par == null ? '—' : formatToPar(t.strokes - t.course_par)} />
          </div>
          {[t.putts, t.fairways_hit, t.gir_hit].some((v) => v != null) && (
            <div style={styles.summaryRow}>
              <SummaryStat label="Putts" value={t.putts ?? '—'} />
              <SummaryStat label="Fairways" value={made(t.fairways_hit, t.fairways_total)} />
              <SummaryStat label="GIR" value={made(t.gir_hit, t.gir_total)} />
            </div>
          )}
          {editable && !data.can_edit && (
            <p style={{ ...shared.muted, marginTop: '1rem' }}>
              This is a tournament score. To change it, open the tournament from Tournament Results.
            </p>
          )}
        </>
      )}
    </div>
  )
}

function SummaryStat({ label, value }) {
  return (
    <div style={styles.summaryStat}>
      <div style={styles.summaryValue}>{value}</div>
      <div style={styles.summaryLabel}>{label}</div>
    </div>
  )
}

function scoreStyle(strokes, par) {
  if (strokes === null) return {}
  const rel = strokes - par
  if (strokes === 1) return { color: '#8a6d00', fontWeight: 'bold' }
  if (rel <= -2) return { color: '#6a1b9a', fontWeight: 'bold' }
  if (rel === -1) return { color: '#c62828', fontWeight: 'bold' }
  if (rel === 0) return { color: colors.primary, fontWeight: 'bold' }
  return { color: '#111' }
}

function formatToPar(n) {
  if (n === 0) return 'E'
  return n > 0 ? `+${n}` : `${n}`
}

const styles = {
  page: shared.page,
  topRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' },
  topActions: { display: 'flex', gap: '0.5rem' },
  editBtn: shared.small,
  deleteBtn: shared.smallDanger,
  editNote: { fontSize: '0.85rem', color: '#8a6d00', background: '#fff8e1', padding: '0.6rem 0.9rem', borderRadius: '0.4rem' },
  subtitle: shared.lead,
  tableWrap: { overflowX: 'auto', marginTop: '1rem' },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' },
  th: { textAlign: 'center', padding: '0.5rem 0.15rem', borderBottom: '2px solid #ddd', whiteSpace: 'nowrap' },
  td: { textAlign: 'center', padding: '0.45rem 0.15rem', borderBottom: '1px solid #eee' },
  editInput: { width: '3rem', padding: '0.3rem', fontSize: '0.95rem', textAlign: 'center' },
  toggleCell: {
    width: '2rem',
    padding: '0.3rem',
    border: '1px solid #ccc',
    borderRadius: '0.3rem',
    background: 'white',
  },
  totalLabel: { padding: '0.6rem 0.4rem', fontWeight: 'bold', borderTop: '2px solid #ddd', textAlign: 'right' },
  totalValue: { padding: '0.6rem 0.4rem', fontWeight: 'bold', borderTop: '2px solid #ddd', textAlign: 'center', color: colors.primary },
  totalToPar: { padding: '0.6rem 0.4rem', fontWeight: 'bold', borderTop: '2px solid #ddd', textAlign: 'center', color: colors.primary },
  editActions: { display: 'flex', gap: '1rem', alignItems: 'center', marginTop: '1.5rem' },
  summaryRow: {
    display: 'flex',
    justifyContent: 'space-around',
    background: colors.grayLight,
    borderRadius: '0.6rem',
    padding: '1rem',
    marginTop: '1.25rem',
  },
  summaryStat: { textAlign: 'center' },
  summaryValue: { ...shared.statValue, fontSize: '1.4rem' },
  summaryLabel: shared.statLabel,
  button: { ...shared.primary, width: 'auto', margin: 0 },
  linkBtn: shared.back,
  error: shared.error,
}
