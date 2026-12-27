import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient.js'
import { colors } from '../theme.js'
import { LineupBoard, QualifierResults, formatDates, formatToPar } from '../components/LineupBoard.jsx'

const API_BASE = import.meta.env.VITE_API_BASE

async function authedFetch(path, options = {}) {
  const { data: sessionData } = await supabase.auth.getSession()
  const token = sessionData.session?.access_token
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...options.headers },
  })
  const text = await res.text()
  if (!res.ok) {
    let detail = null
    try { detail = JSON.parse(text).detail } catch { /* not JSON: show it as is */ }
    throw new Error(typeof detail === 'string' ? detail : text)
  }
  return text ? JSON.parse(text) : null
}

const LINEUP_SPOTS = 8
const CUT_OPTIONS = [5, 6, 7, 8]

const EMPTY_FORM = {
  scheduleId: '', name: '', courseName: '', coursePar: '', start: '', end: '', rounds: '1',
}

// Coach-only. A lineup fills itself from the qualifier scores: best five
// start, the next three are individual spots, and the cut line says how many
// travel. The coach can change the players and order at any point, then enter
// tournament scores for whoever made the trip.
export default function Lineup({ onBack }) {
  const [team, setTeam] = useState(null) // 'men' | 'women', chosen first
  const [view, setView] = useState('list') // 'list' | 'form' | 'detail'
  const [lineups, setLineups] = useState(null)
  const [detail, setDetail] = useState(null)
  const [schedule, setSchedule] = useState([]) // season tournaments to pick from
  const [form, setForm] = useState(EMPTY_FORM)
  const [editingId, setEditingId] = useState(null) // the lineup being edited in the form; null = new
  const [roster, setRoster] = useState(null)
  const [draft, setDraft] = useState(null) // [{player_id, full_name}] in order while changing the lineup
  const [scoringFor, setScoringFor] = useState(null) // entry id with the score box open
  const [strokes, setStrokes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (!team) return
    setLineups(null)
    setRoster(null)
    loadLineups()
    authedFetch('/team/players')
      .then((all) => setRoster(all.filter((p) => p.team === team && p.role !== 'coach')))
      .catch((err) => setError(err.message))
    // Lineups work without a schedule, so a failure here only hides the picker.
    authedFetch(`/schedule/tournaments?team=${team}`)
      .then((all) => setSchedule(all.filter((t) => t.status !== 'cancelled')))
      .catch(() => setSchedule([]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [team])

  function loadLineups() {
    return authedFetch(`/lineups?team=${team}`).then(setLineups).catch((err) => setError(err.message))
  }

  // Runs one request at a time and puts any problem on screen.
  async function run(action) {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const send = (path, method, body) =>
    authedFetch(`/lineups${path}`, { method, body: body ? JSON.stringify(body) : undefined })

  function showList() {
    setError(null)
    setView('list')
    loadLineups()
  }

  function openDetail(id) {
    setView('detail')
    setDetail(null)
    setDraft(null)
    setScoringFor(null)
    run(async () => setDetail(await authedFetch(`/lineups/${id}`)))
  }

  function openForm(lineup) {
    setError(null)
    setEditingId(lineup?.id ?? null)
    setForm(lineup ? {
      scheduleId: lineup.schedule_tournament_id ?? '',
      name: lineup.name,
      courseName: lineup.course_name ?? '',
      coursePar: lineup.course_par ?? '',
      start: lineup.qualifier_start ?? '',
      end: lineup.qualifier_end ?? '',
      rounds: String(lineup.qualifier_rounds),
    } : EMPTY_FORM)
    setView('form')
  }

  function pickTournament(id) {
    const t = schedule.find((x) => x.id === id)
    setForm({
      ...form,
      scheduleId: id,
      ...(t ? { name: t.name, courseName: t.course_name ?? '', coursePar: t.course_par ?? '' } : {}),
    })
  }

  function saveForm() {
    const body = {
      name: form.name.trim(),
      course_name: form.courseName.trim() || null,
      course_par: form.coursePar === '' ? null : Number(form.coursePar),
      qualifier_start: form.start || null,
      qualifier_end: form.end || null,
      qualifier_rounds: Number(form.rounds),
    }
    if (schedule.length > 0) body.schedule_tournament_id = form.scheduleId || null
    run(async () => {
      setDetail(editingId ? await send(`/${editingId}`, 'PATCH', body) : await send('', 'POST', { ...body, team }))
      setDraft(null)
      setView('detail')
    })
  }

  const setCutLine = (n) => run(async () => setDetail(await send(`/${detail.id}`, 'PATCH', { cut_line: n })))

  const savePlayers = (players) => run(async () => {
    setDetail(await send(`/${detail.id}/players`, 'PUT', { player_ids: players.map((p) => p.player_id) }))
    setDraft(null)
  })

  function followQualifier() {
    if (!window.confirm('Drop your changes and fill the lineup from the qualifier scores again?')) return
    run(async () => {
      setDetail(await send(`/${detail.id}/follow-qualifier`, 'POST'))
      setDraft(null)
    })
  }

  const saveScore = (entryId) => run(async () => {
    await send(`/${detail.id}/entries/${entryId}/rounds`, 'POST', { strokes: Number(strokes) })
    setScoringFor(null)
    setStrokes('')
    setDetail(await authedFetch(`/lineups/${detail.id}`))
  })

  function move(index, by) {
    const next = [...draft]
    const [p] = next.splice(index, 1)
    next.splice(index + by, 0, p)
    setDraft(next)
  }

  const errorLine = error && <p style={styles.error} role="alert">{error}</p>

  if (!team) {
    return (
      <div style={styles.page}>
        <button style={styles.linkBtn} onClick={onBack}>← Back</button>
        <h2>Manage Lineup</h2>
        <p style={styles.subtitleText}>Which team?</p>
        <button style={styles.roundTypeBtn} onClick={() => setTeam('men')}>
          <div style={styles.roundTypeName}>Men's Lineup</div>
        </button>
        <button style={styles.roundTypeBtn} onClick={() => setTeam('women')}>
          <div style={styles.roundTypeName}>Women's Lineup</div>
        </button>
      </div>
    )
  }

  const teamName = team === 'men' ? "Men's" : "Women's"

  if (view === 'form') {
    const field = (key) => ({ id: `lineup-${key}`, value: form[key], onChange: (e) => setForm({ ...form, [key]: e.target.value }) })
    return (
      <div style={styles.page}>
        <button style={styles.linkBtn} onClick={() => (editingId ? setView('detail') : showList())}>← Back</button>
        <h2>{editingId ? 'Edit Details' : `New ${teamName} Lineup`}</h2>

        {schedule.length > 0 && (
          <>
            <label style={styles.label} htmlFor="lineup-scheduleId">Tournament on the schedule</label>
            <select style={styles.input} id="lineup-scheduleId" value={form.scheduleId} onChange={(e) => pickTournament(e.target.value)}>
              <option value="">Not on the schedule</option>
              {schedule.map((t) => (
                <option key={t.id} value={t.id}>{t.name}{t.start_date ? ` (${formatDates(t.start_date, t.end_date || t.start_date)})` : ''}</option>
              ))}
            </select>
          </>
        )}

        <label style={styles.label} htmlFor="lineup-name">Tournament name</label>
        <input style={styles.input} {...field('name')} placeholder="e.g. NE10 Championship" />

        <label style={styles.label} htmlFor="lineup-courseName">Course name</label>
        <input style={styles.input} {...field('courseName')} placeholder="e.g. Pleasant Valley" />

        <label style={styles.label} htmlFor="lineup-coursePar">Course par</label>
        <input style={styles.input} type="number" inputMode="numeric" {...field('coursePar')} placeholder="e.g. 72" />

        <h3 style={styles.sectionTitle}>Qualifier</h3>
        <p style={styles.hint}>Signed qualifier cards from these days fill the lineup. Leave the days blank to pick it yourself.</p>
        <div style={styles.dateRow}>
          <div style={styles.dateCol}>
            <label style={styles.label} htmlFor="lineup-start">First day</label>
            <input style={styles.input} type="date" {...field('start')}
              onChange={(e) => setForm({ ...form, start: e.target.value, end: form.end || e.target.value })} />
          </div>
          <div style={styles.dateCol}>
            <label style={styles.label} htmlFor="lineup-end">Last day</label>
            <input style={styles.input} type="date" min={form.start} {...field('end')} />
          </div>
        </div>
        <label style={styles.label} htmlFor="lineup-rounds">Rounds that count</label>
        <select style={styles.input} {...field('rounds')}>
          {Array.from({ length: 10 }, (_, i) => String(i + 1)).map((n) => <option key={n} value={n}>{n}</option>)}
        </select>

        {errorLine}
        <button style={styles.button} onClick={saveForm} disabled={busy || !form.name.trim()}>
          {busy ? 'Saving…' : editingId ? 'Save Details' : 'Create Lineup'}
        </button>
      </div>
    )
  }

  if (view === 'detail') {
    if (!detail) {
      return (
        <div style={styles.page}>
          <button style={styles.linkBtn} onClick={showList}>← Back to lineups</button>
          {errorLine || <p>Loading…</p>}
        </div>
      )
    }

    const editing = draft !== null
    const hasScores = detail.entries.some((e) => e.rounds.length > 0)
    const shown = editing
      ? draft.map((p, i) => ({
          ...p,
          slot: i + 1,
          category: i + 1 > detail.cut_line ? 'Below Cut Line' : i < 5 ? 'Starting Lineup' : 'Individual',
        }))
      : detail.entries
    const addable = (roster || []).filter((p) => !(draft || []).some((d) => d.player_id === p.id))

    return (
      <div style={styles.page}>
        <button style={styles.linkBtn} onClick={showList}>← Back to lineups</button>
        <h2 style={{ marginBottom: '0.25rem' }}>{detail.name}</h2>
        <p style={styles.hint}>
          {[detail.course_name, detail.course_par && `Par ${detail.course_par}`].filter(Boolean).join(' · ') || 'No course set'}
          {' · '}
          <button style={styles.inlineLink} onClick={() => openForm(detail)}>Edit details</button>
        </p>

        <div style={styles.cutRow} role="group" aria-label="Cut line">
          <span style={styles.cutLabel}>Taking</span>
          {CUT_OPTIONS.map((n) => (
            <button
              key={n}
              style={{ ...styles.cutBtn, ...(detail.cut_line === n ? styles.cutBtnActive : {}) }}
              aria-pressed={detail.cut_line === n}
              onClick={() => setCutLine(n)}
              disabled={busy}
            >
              {n}
            </button>
          ))}
          <span style={styles.cutLabel}>players</span>
        </div>

        <p style={styles.status}>
          {editing
            ? 'Changing the lineup. Nothing is saved until you tap Save Lineup.'
            : detail.coach_set
              ? 'Set by you. New qualifier scores will not change it.'
              : detail.qualifier_start
                ? 'Filling from qualifier scores as cards are signed.'
                : 'No qualifier days set. Pick the players yourself, or add the days under Edit details.'}
        </p>

        <LineupBoard
          entries={shown}
          cutLine={detail.cut_line}
          renderActions={editing ? (e, i) => (
            <div style={styles.moveRow}>
              <button style={styles.moveBtn} aria-label={`Move ${e.full_name} up`} onClick={() => move(i, -1)} disabled={i === 0}>▲</button>
              <button style={styles.moveBtn} aria-label={`Move ${e.full_name} down`} onClick={() => move(i, 1)} disabled={i === draft.length - 1}>▼</button>
              <button style={styles.moveBtn} aria-label={`Remove ${e.full_name}`} onClick={() => setDraft(draft.filter((_, j) => j !== i))}>✕</button>
            </div>
          ) : undefined}
          renderExtra={editing || !detail.coach_set ? undefined : (e) => (
            <>
              {e.rounds.length > 0 && (
                <div style={styles.roundLine}>
                  Tournament: {e.rounds.map((r) => `${r.strokes} (${formatToPar(r.to_par)})`).join(', ')}
                </div>
              )}
              {e.slot <= detail.cut_line && e.rounds.length < 3 && (scoringFor === e.id ? (
                <div style={styles.scoreForm}>
                  <input
                    style={styles.scoreInput}
                    type="number"
                    inputMode="numeric"
                    aria-label={`Tournament score for ${e.full_name}`}
                    placeholder="Total score"
                    value={strokes}
                    onChange={(ev) => setStrokes(ev.target.value)}
                    autoFocus
                  />
                  <button style={styles.smallBtn} onClick={() => setScoringFor(null)}>Cancel</button>
                  <button style={styles.smallBtnPrimary} onClick={() => saveScore(e.id)} disabled={busy || !(Number(strokes) > 0)}>Save</button>
                </div>
              ) : (
                <button style={styles.addRoundBtn} onClick={() => { setScoringFor(e.id); setStrokes('') }}>
                  + Tournament round {e.rounds.length + 1}
                </button>
              ))}
            </>
          )}
        />

        {editing && draft.length < LINEUP_SPOTS && (
          <select
            style={{ ...styles.input, marginTop: '0.75rem' }}
            aria-label="Add a player"
            value=""
            onChange={(e) => {
              const p = roster.find((x) => x.id === e.target.value)
              setDraft([...draft, { player_id: p.id, full_name: p.full_name }])
            }}
          >
            <option value="">+ Add a player to spot {draft.length + 1}</option>
            {addable.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        )}

        {errorLine}

        {editing ? (
          <>
            <button style={styles.button} onClick={() => savePlayers(draft)} disabled={busy || draft.length === 0}>
              {busy ? 'Saving…' : 'Save Lineup'}
            </button>
            <button style={styles.secondaryBtn} onClick={() => { setDraft(null); setError(null) }} disabled={busy}>Cancel</button>
          </>
        ) : (
          <>
            {!detail.coach_set && detail.entries.length > 0 && (
              <>
                <button style={styles.button} onClick={() => savePlayers(detail.entries)} disabled={busy}>Lock In Lineup</button>
                <p style={styles.hint}>Lock it in when the qualifier is done, so you can enter tournament scores.</p>
              </>
            )}
            <button
              style={styles.secondaryBtn}
              onClick={() => { setError(null); setDraft(detail.entries.map(({ player_id, full_name }) => ({ player_id, full_name }))) }}
              disabled={busy || !roster}
            >
              {detail.entries.length ? 'Change Lineup' : 'Pick Players'}
            </button>
            {detail.coach_set && detail.qualifier_start && !hasScores && (
              <button style={styles.secondaryBtn} onClick={followQualifier} disabled={busy}>Go Back to Qualifier Order</button>
            )}
          </>
        )}

        <QualifierResults lineup={detail} />
      </div>
    )
  }

  // view === 'list'
  return (
    <div style={styles.page}>
      <button style={styles.linkBtn} onClick={() => { setError(null); setTeam(null) }}>← Back</button>
      <h2>{teamName} Lineups</h2>
      <button style={styles.button} onClick={() => openForm(null)}>+ New Lineup</button>

      {errorLine}
      {!lineups ? (
        !error && <p>Loading…</p>
      ) : lineups.length === 0 ? (
        <p style={styles.muted}>No lineups yet.</p>
      ) : (
        lineups.map((l) => (
          <button key={l.id} style={styles.lineupRow} onClick={() => openDetail(l.id)}>
            <div style={styles.entryName}>{l.name}</div>
            <div style={styles.entryCategory}>
              {l.course_name || 'No course set'}
              {l.qualifier_start ? ` · Qualifier ${formatDates(l.qualifier_start, l.qualifier_end)}` : ''}
            </div>
          </button>
        ))
      )}
    </div>
  )
}

const styles = {
  page: {
    fontFamily: 'system-ui, sans-serif',
    padding: '1.5rem',
    maxWidth: 480,
    margin: '1.5rem auto',
    background: colors.white,
    borderRadius: '0.75rem',
    boxShadow: '0 2px 10px rgba(0,0,0,0.06)',
  },
  subtitleText: { color: colors.textMuted, marginTop: '-0.25rem' },
  label: { display: 'block', marginTop: '1rem', fontWeight: 600 },
  input: { width: '100%', padding: '0.75rem', fontSize: '1.05rem', marginTop: '0.25rem', boxSizing: 'border-box' },
  sectionTitle: { marginTop: '1.75rem', marginBottom: '0.25rem' },
  button: {
    width: '100%',
    padding: '1rem',
    marginTop: '1.5rem',
    background: colors.primary,
    color: colors.white,
    border: 'none',
    borderRadius: '0.5rem',
    fontSize: '1.05rem',
    fontWeight: 600,
  },
  roundTypeBtn: {
    display: 'block',
    width: '100%',
    textAlign: 'left',
    background: colors.primary,
    border: 'none',
    borderRadius: '0.6rem',
    padding: '1.1rem',
    marginBottom: '0.75rem',
    cursor: 'pointer',
  },
  roundTypeName: { fontWeight: 'bold', color: 'white', fontSize: '1.05rem' },
  linkBtn: {
    display: 'block',
    marginBottom: '1rem',
    background: 'none',
    border: 'none',
    color: colors.primary,
    textDecoration: 'underline',
    fontSize: '0.95rem',
    cursor: 'pointer',
    padding: 0,
  },
  lineupRow: {
    display: 'block',
    width: '100%',
    textAlign: 'left',
    background: colors.grayLight,
    border: 'none',
    borderRadius: '0.6rem',
    padding: '1rem',
    marginTop: '0.75rem',
    cursor: 'pointer',
  },
  entryName: { fontWeight: 'bold', fontSize: '1.05rem' },
  entryCategory: { fontSize: '0.8rem', color: colors.textMuted, marginTop: '0.15rem' },
  roundLine: { fontSize: '0.85rem', color: '#444', marginTop: '0.5rem' },
  addRoundBtn: {
    marginTop: '0.75rem',
    padding: '0.5rem 0.9rem',
    fontSize: '0.85rem',
    border: `1px dashed ${colors.primary}`,
    borderRadius: '0.4rem',
    background: 'none',
    color: colors.primary,
  },
  scoreForm: { marginTop: '0.75rem', display: 'flex', gap: '0.5rem' },
  scoreInput: { flex: 1, minWidth: 0, padding: '0.6rem', fontSize: '0.95rem', border: `1px solid ${colors.gray}`, borderRadius: '0.4rem' },
  smallBtn: { padding: '0.5rem 0.9rem', fontSize: '0.85rem', border: `1px solid ${colors.gray}`, borderRadius: '0.4rem', background: 'white' },
  smallBtnPrimary: { padding: '0.5rem 0.9rem', fontSize: '0.85rem', border: 'none', borderRadius: '0.4rem', background: colors.primary, color: 'white' },
  muted: { color: '#888', marginTop: '0.75rem' },
  error: { color: colors.error, marginTop: '0.75rem' },
  hint: { color: colors.textMuted, fontSize: '0.9rem', margin: '0.25rem 0 0.5rem' },
  dateRow: { display: 'flex', gap: '0.75rem' },
  dateCol: { flex: 1, minWidth: 0 },
  inlineLink: {
    background: 'none', border: 'none', padding: 0, font: 'inherit', color: colors.primary,
    textDecoration: 'underline', cursor: 'pointer',
  },
  cutRow: { display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '1rem' },
  cutLabel: { fontWeight: 600 },
  cutBtn: {
    flex: 1, padding: '0.7rem 0', fontSize: '1.05rem', fontWeight: 600, background: 'white', color: colors.primary,
    border: `2px solid ${colors.primary}`, borderRadius: '0.5rem', cursor: 'pointer',
  },
  cutBtnActive: { background: colors.primary, color: 'white' },
  status: { fontSize: '0.9rem', color: colors.textMuted, margin: '0.9rem 0 0.25rem' },
  moveRow: { display: 'flex', gap: '0.35rem' },
  moveBtn: {
    width: '2.6rem', height: '2.6rem', background: 'white', color: colors.primary,
    border: `1px solid ${colors.gray}`, borderRadius: '0.4rem', cursor: 'pointer',
  },
  secondaryBtn: {
    width: '100%', marginTop: '0.75rem', padding: '0.85rem', fontSize: '1rem', fontWeight: 600, background: 'white',
    color: colors.primary, border: `2px solid ${colors.primary}`, borderRadius: '0.5rem', cursor: 'pointer',
  },
}
