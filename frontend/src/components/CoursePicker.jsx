import { useEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient.js'
import { colors } from '../theme.js'
import { shared } from '../ui.js'

const API_BASE = import.meta.env.VITE_API_BASE

async function api(path, options = {}) {
  const { data: sessionData } = await supabase.auth.getSession()
  const token = sessionData.session?.access_token
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
  })
  if (!res.ok) {
    const text = await res.text()
    try {
      throw new Error(JSON.parse(text).detail || text)
    } catch (err) {
      if (err instanceof SyntaxError) throw new Error(text)
      throw err
    }
  }
  return res.json()
}

// Every tee box is saved as its own course row. Shows them as one course each,
// in the order given; tapping one with several tees asks which.
function byCourse(rows) {
  const groups = new Map()
  for (const c of rows) {
    const key = c.external_id || c.id
    if (!groups.has(key)) {
      const suffix = c.tee_name ? ` · ${c.tee_name} (${c.gender === 'female' ? 'Women' : 'Men'})` : ''
      const label = suffix && c.name.endsWith(suffix) ? c.name.slice(0, -suffix.length) : c.name
      groups.set(key, { key, label, city: c.city, state: c.state, rows: [] })
    }
    groups.get(key).rows.push(c)
  }
  return [...groups.values()]
}

// Courses from the backup source must carry this credit (their data license).
export const fromBackup = (externalId) => String(externalId || '').startsWith('ogapi:')
export function BackupCredit() {
  return (
    <p style={{ ...styles.hint, fontSize: '0.8rem' }}>
      <a href="https://opengolfapi.org/attribution" target="_blank" rel="noreferrer" style={{ color: 'inherit' }}>
        © OpenStreetMap contributors (ODbL 1.0) via OpenGolfAPI
      </a>
    </p>
  )
}

// Searchable course picker. Type a name; saved courses show first, then the
// national course database. Picking an online course asks which tee box, then
// copies the course with every tee into the app's own database.
//
//   value      currently selected course id ('' if none)
//   savedCourses  [{id, name}] already in the app — shown before you type
//   onSelect   called with { id, name } once a course is chosen/imported
export default function CoursePicker({ value, savedCourses = [], onSelect }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState(null)
  const [searching, setSearching] = useState(false)
  const [openCourse, setOpenCourse] = useState(null) // { external_id, label, tees } while choosing a tee
  const [loadingTees, setLoadingTees] = useState(null)
  const [importing, setImporting] = useState(null)
  const [selected, setSelected] = useState(null) // { id, name } the person picked in this component
  const [error, setError] = useState(null)
  const [showAll, setShowAll] = useState(false)
  const latestSearch = useRef(0)
  const teesCache = useRef({}) // external_id -> tee list
  const onlineCache = useRef({}) // query -> online results, so repeating a search costs nothing

  // Search our own saved courses as they type. The online course database is
  // only asked when nothing saved matches (or they tap the button), because
  // every online search counts against the daily limit.
  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) {
      setResults(null)
      setSearching(false)
      return
    }
    setSearching(true)
    const ticket = ++latestSearch.current
    const timer = setTimeout(async () => {
      try {
        const r = await api(`/course-search?q=${encodeURIComponent(q)}`)
        if (ticket !== latestSearch.current) return
        setResults({ ...r, onlineSearched: false })
        if (r.saved.length === 0 && r.online_enabled && q.length >= 3) await runOnline(q, ticket)
      } catch (err) {
        if (ticket === latestSearch.current) setError(err.message)
      } finally {
        if (ticket === latestSearch.current) setSearching(false)
      }
    }, 450)
    return () => clearTimeout(timer)
  }, [query])

  async function runOnline(q, ticket, backup = false) {
    const key = q.toLowerCase() + (backup ? ' (backup)' : '')
    let o = onlineCache.current[key]
    if (!o) {
      o = await api(`/course-search?q=${encodeURIComponent(q)}&online=true${backup ? '&backup=true' : ''}`)
      if (!o.online_error) onlineCache.current[key] = o
    }
    if (ticket !== latestSearch.current) return
    setResults((prev) => (prev ? { ...prev, online: o.online, online_error: o.online_error, from_backup: o.from_backup, onlineSearched: true } : prev))
  }

  async function searchOnlineClick(backup = false) {
    setError(null)
    setSearching(true)
    try {
      await runOnline(query.trim(), latestSearch.current, backup)
    } catch (err) {
      setError(err.message)
    } finally {
      setSearching(false)
    }
  }

  function choose(course) {
    setSelected(course)
    setOpenCourse(null)
    setQuery('')
    setResults(null)
    setError(null)
    onSelect(course)
  }

  async function openOnline(c) {
    setError(null)
    setLoadingTees(c.external_id)
    try {
      const data = teesCache.current[c.external_id] || await api(`/course-tees?external_id=${encodeURIComponent(c.external_id)}`)
      teesCache.current[c.external_id] = data
      setOpenCourse({
        external_id: c.external_id,
        label: [data.club_name, data.course_name && data.course_name !== data.club_name ? data.course_name : null]
          .filter(Boolean)
          .join(' — '),
        tees: data.tees,
      })
    } catch (err) {
      setError(err.message)
    } finally {
      setLoadingTees(null)
    }
  }

  function openSaved(group) {
    if (group.rows.length === 1) {
      choose({ id: group.rows[0].id, name: group.rows[0].name })
      return
    }
    const tees = group.rows.map((c) => ({ ...c, local_course_id: c.id, local_name: c.name }))
    // Men's tees first, longest first.
    tees.sort((a, b) => (a.gender === 'female') - (b.gender === 'female') || (b.course_rating || 0) - (a.course_rating || 0))
    setError(null)
    setOpenCourse({ external_id: group.rows[0].external_id, label: group.label, tees })
  }

  async function pickTee(tee) {
    if (tee.local_course_id) {
      choose({ id: tee.local_course_id, name: tee.local_name || `${openCourse.label} · ${tee.tee_name}` })
      return
    }
    setError(null)
    setImporting(tee.tee_name + tee.gender)
    try {
      choose(
        await api('/course-import', {
          method: 'POST',
          body: JSON.stringify({ external_id: openCourse.external_id, tee_name: tee.tee_name, gender: tee.gender }),
        }),
      )
    } catch (err) {
      setError(err.message)
    } finally {
      setImporting(null)
    }
  }

  const currentName = value
    ? (selected && selected.id === value ? selected.name : savedCourses.find((c) => c.id === value)?.name)
    : null

  if (value && currentName) {
    return (
      <div style={styles.selectedBox}>
        <div>
          <div style={styles.selectedLabel}>Course</div>
          <div style={styles.selectedName}>{currentName}</div>
        </div>
        <button type="button" style={styles.changeBtn} onClick={() => { setSelected(null); onSelect({ id: '', name: '' }) }}>
          Change
        </button>
      </div>
    )
  }

  // Newest first, so a course you just added is right at the top.
  const recentFirst = [...savedCourses].sort((a, b) => (b.created_at || '9').localeCompare(a.created_at || '9'))
  const groups = byCourse(results ? results.saved : recentFirst)
  const showSaved = results || showAll ? groups : groups.slice(0, 8)
  const showSavedHeading = !openCourse && showSaved.length > 0

  return (
    <div>
      <label style={styles.label}>Course</label>
      <input
        style={styles.input}
        value={query}
        onChange={(e) => { setQuery(e.target.value); setOpenCourse(null) }}
        placeholder="Search any course — name or town"
        autoComplete="off"
      />

      {error && <p style={styles.error}>{error}</p>}

      {openCourse ? (
        <div style={styles.panel}>
          <div style={styles.panelTitle}>{openCourse.label}</div>
          <div style={styles.hint}>Which tees?</div>
          {openCourse.tees.length === 0 && <div style={styles.hint}>No complete scorecards are available for this course.</div>}
          {fromBackup(openCourse.external_id) && <BackupCredit />}
          {openCourse.tees.map((t) => (
            <button
              key={t.tee_name + t.gender}
              type="button"
              style={styles.row}
              disabled={!!importing}
              onClick={() => pickTee(t)}
            >
              <span style={styles.rowMain}>
                {t.tee_name} <span style={styles.rowTag}>{t.gender === 'female' ? "Women's" : "Men's"}</span>
              </span>
              <span style={styles.rowSub}>
                {[
                  t.total_yards && `${t.total_yards} yds`,
                  t.par_total && `Par ${t.par_total}`,
                  t.course_rating && t.slope_rating && `${t.course_rating} / ${t.slope_rating}`,
                  t.number_of_holes === 9 && '9 holes',
                ].filter(Boolean).join(' · ')}
                {importing === t.tee_name + t.gender && ' — adding…'}
              </span>
            </button>
          ))}
          <button type="button" style={styles.linkBtn} onClick={() => setOpenCourse(null)}>← Back to results</button>
        </div>
      ) : (
        <>
          {showSavedHeading && (
            <div style={styles.panel}>
              <div style={styles.panelTitle}>{results ? 'Saved courses' : 'Your courses (newest first)'}</div>
              {showSaved.map((g) => (
                <button key={g.key} type="button" style={styles.row} onClick={() => openSaved(g)}>
                  <span style={styles.rowMain}>{g.rows.length === 1 ? g.rows[0].name : g.label}</span>
                  {(g.city || g.rows.length > 1) && (
                    <span style={styles.rowSub}>
                      {[[g.city, g.state].filter(Boolean).join(', '), g.rows.length > 1 && `${g.rows.length} tees`].filter(Boolean).join(' · ')}
                    </span>
                  )}
                </button>
              ))}
              {!results && groups.length > 8 && (
                <button type="button" style={styles.linkBtn} onClick={() => setShowAll(!showAll)}>
                  {showAll ? 'Show fewer' : `Show all ${groups.length} saved courses`}
                </button>
              )}
            </div>
          )}

          {searching && <p style={styles.hint}>Searching…</p>}

          {results && results.online.length > 0 && (
            <div style={styles.panel}>
              <div style={styles.panelTitle}>{results.from_backup ? 'Backup course source' : 'Course database'}</div>
              {results.online.map((c) => (
                <button
                  key={c.external_id}
                  type="button"
                  style={styles.row}
                  disabled={loadingTees === c.external_id}
                  onClick={() => openOnline(c)}
                >
                  <span style={styles.rowMain}>
                    {[c.club_name, c.course_name && c.course_name !== c.club_name ? c.course_name : null].filter(Boolean).join(' — ')}
                  </span>
                  <span style={styles.rowSub}>
                    {[c.city, c.state].filter(Boolean).join(', ')}
                    {loadingTees === c.external_id && ' — loading tees…'}
                  </span>
                </button>
              ))}
            </div>
          )}

          {results && !searching && results.saved.length > 0 && !results.onlineSearched && results.online_enabled && (
            <button type="button" style={styles.linkBtn} onClick={() => searchOnlineClick()}>
              Not listed? Search the course database
            </button>
          )}

          {results && !searching && results.onlineSearched && !results.from_backup && results.online.length > 0 && (
            <button type="button" style={styles.linkBtn} onClick={() => searchOnlineClick(true)}>
              Still not listed? Try the backup source
            </button>
          )}
          {(results?.from_backup ? results.online.length > 0 : showSaved.some((g) => fromBackup(g.key))) && <BackupCredit />}

          {results && !searching && results.saved.length === 0 && results.online.length === 0 &&
            (results.onlineSearched || !results.online_enabled) && (
            <p style={styles.hint}>
              No matches.{' '}
              {results.online_error
                ? results.online_error
                : !results.online_enabled
                  ? 'Online course search isn\'t turned on yet, so only saved courses show.'
                  : 'Try just the club name, or add it manually.'}
            </p>
          )}
          {results?.from_backup && !searching && results.saved.length > 0 && results.online.length === 0 && (
            <p style={styles.hint}>The course database and the backup source have no other matches.</p>
          )}
          {results && results.onlineSearched && results.online_error && (results.saved.length > 0 || results.online.length > 0) && (
            <p style={styles.hint}>{results.online_error}</p>
          )}
        </>
      )}
    </div>
  )
}

const styles = {
  label: shared.label,
  input: shared.input,
  hint: shared.muted,
  error: shared.error,
  panel: {
    marginTop: '0.5rem',
    border: `1px solid ${colors.gray}`,
    borderRadius: '0.6rem',
    background: 'white',
    overflow: 'hidden',
  },
  panelTitle: {
    padding: '0.5rem 0.75rem',
    background: colors.grayLight,
    fontSize: '0.75rem',
    fontWeight: 700,
    letterSpacing: '0.05em',
    textTransform: 'uppercase',
    color: colors.primary,
  },
  row: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: '0.1rem',
    width: '100%',
    textAlign: 'left',
    padding: '0.7rem 0.75rem',
    background: 'white',
    border: 'none',
    borderTop: `1px solid ${colors.grayLight}`,
    cursor: 'pointer',
    fontSize: '1rem',
    color: colors.black,
  },
  rowMain: shared.rowTitle,
  rowSub: shared.rowSub,
  rowTag: {
    marginLeft: '0.4rem',
    fontSize: '0.7rem',
    fontWeight: 600,
    padding: '0.1rem 0.4rem',
    borderRadius: '0.7rem',
    background: colors.grayLight,
    color: colors.primary,
  },
  linkBtn: { ...shared.textButton, display: 'block', margin: '0 0.9rem' },
  selectedBox: {
    marginTop: '1rem',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '0.75rem',
    padding: '0.75rem 1rem',
    border: `2px solid ${colors.primary}`,
    borderRadius: '0.6rem',
    background: colors.grayLight,
  },
  selectedLabel: { fontSize: '0.7rem', fontWeight: 700, color: colors.primary, textTransform: 'uppercase', letterSpacing: '0.05em' },
  selectedName: shared.rowTitle,
  changeBtn: { ...shared.small, background: colors.white },
}
