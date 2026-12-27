import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { colors, fonts } from '../theme.js'

const API_BASE = import.meta.env.VITE_API_BASE

function formatToPar(n) {
  if (n == null) return '—'
  if (n === 0) return 'E'
  return n > 0 ? `+${n}` : `${n}`
}

function thruText(row) {
  if (!row.holes_played) return '—'
  return row.completed ? 'F' : `${row.holes_played}`
}

// Each format scores differently. This turns any of them into the same
// simple row: a name, a value to rank on, the text to show, holes played,
// and (for teams) who's on it.
const SCORE_COLUMN = { stableford: 'POINTS', wolf: 'POINTS', skins: 'SKINS' }

function toRow(format, r) {
  if (format === 'stableford') {
    return { name: r.player_name, value: r.points, text: r.points ?? '—', thru: thruText(r) }
  }
  if (format === 'wolf') return { name: r.player_name, value: r.points, text: r.points }
  if (format === 'skins') return { name: r.player_name, value: r.skins, text: r.skins }
  if (format === 'stroke_individual') {
    return { name: r.player_name, value: r.score_to_par, text: formatToPar(r.score_to_par), thru: thruText(r), toPar: true }
  }

  // Team formats: one shared ball (names only) or individual scorecards.
  const detail = r.member_names
    ? r.member_names.join(', ')
    : r.members
        .map((m) => (m.holes_played ? `${m.player_name} ${formatToPar(m.score_to_par)} (${m.holes_played})` : m.player_name))
        .join(', ')
  return {
    name: r.team_name,
    detail,
    value: r.team_score_to_par,
    text: formatToPar(r.team_score_to_par),
    thru: r.holes_played == null ? undefined : thruText(r),
    toPar: true,
  }
}

// Tour-style positions: ties share a rank with a "T" (T1, T1, 3). The
// backend already sorts best first; anyone without a score has no position.
function withPositions(rows) {
  return rows.map((row) => {
    if (row.value == null) return { ...row, pos: '—' }
    const first = rows.findIndex((r) => r.value === row.value) + 1
    const tied = rows.filter((r) => r.value === row.value).length > 1
    return { ...row, pos: tied ? `T${first}` : `${first}` }
  })
}

function HeadToHead({ data }) {
  const isCup = data.format_type === 'greyhound_cup'
  const { team_a: a, team_b: b, status } = data
  const leader = status > 0 ? a : b

  let summary = `Thru ${data.thru} of ${data.total_holes}`
  if (!data.thru) summary = 'No holes finished by both sides yet'
  else if (data.closed_out) summary = `${leader} wins ${data.closed_out_margin.replace('&', ' & ')}`

  return (
    <div style={styles.match}>
      <div style={styles.matchRow}>
        <span style={styles.matchSide}>{a}</span>
        <span style={styles.matchScore}>
          {isCup ? `${data.cup_points_a} – ${data.cup_points_b}` : status === 0 ? 'All square' : `${Math.abs(status)} UP`}
        </span>
        <span style={{ ...styles.matchSide, textAlign: 'right' }}>{b}</span>
      </div>
      {!isCup && status !== 0 && !data.closed_out && <p style={styles.matchNote}>{leader} leads</p>}
      <p style={styles.matchNote}>{summary}</p>
      {isCup && data.segments.map((s, i) => (
        <div key={i} style={styles.segment}>
          <span>Segment {i + 1}</span>
          <span>{s.points_a} – {s.points_b}</span>
        </div>
      ))}
      {isCup && data.thru > 0 && (
        <p style={styles.matchNote}>Holes won: {data.tiebreaker_holes_a} – {data.tiebreaker_holes_b}</p>
      )}
    </div>
  )
}

function Table({ data }) {
  const rows = withPositions(data.leaderboard.map((r) => toRow(data.format_type, r)))
  if (rows.length === 0) return <p style={styles.message}>No scores yet. Check back once play starts.</p>

  const showThru = rows.some((r) => r.thru !== undefined)
  const columns = { gridTemplateColumns: showThru ? '3rem 1fr 4.5rem 3.5rem' : '3rem 1fr 4.5rem' }

  return (
    <>
      <div style={{ ...styles.headerRow, ...columns }}>
        <span>POS</span>
        <span>{rows[0].detail === undefined ? 'PLAYER' : 'TEAM'}</span>
        <span style={styles.right}>{SCORE_COLUMN[data.format_type] || 'TO PAR'}</span>
        {showThru && <span style={styles.right}>THRU</span>}
      </div>
      {rows.map((row, i) => (
        <div key={i} style={{ ...styles.row, ...columns, ...(i % 2 === 1 ? styles.rowAlt : {}) }}>
          <span style={styles.pos}>{row.pos}</span>
          <span style={styles.nameCell}>
            <span style={styles.name}>{row.name}</span>
            {row.detail && <span style={styles.detail}>{row.detail}</span>}
          </span>
          <span style={{ ...styles.score, color: row.toPar && row.value < 0 ? colors.scoreUnder : colors.black }}>
            {row.text}
          </span>
          {showThru && <span style={styles.thru}>{row.thru}</span>}
        </div>
      ))}
      {data.carryover_pending > 0 && (
        <p style={styles.matchNote}>
          {data.carryover_pending} skin{data.carryover_pending === 1 ? '' : 's'} carrying over
        </p>
      )}
    </>
  )
}

function Notice({ children }) {
  return (
    <div style={styles.wrap}>
      <div style={styles.card}><p style={styles.message}>{children}</p></div>
    </div>
  )
}

export default function Leaderboard() {
  const { slug } = useParams()
  const [data, setData] = useState(null)
  const [notFound, setNotFound] = useState(false)
  const [offline, setOffline] = useState(false)

  useEffect(() => {
    let active = true
    setData(null)
    setNotFound(false)
    setOffline(false)

    async function load() {
      try {
        const res = await fetch(`${API_BASE}/public/events/${encodeURIComponent(slug)}/leaderboard`)
        if (!active) return
        if (res.status === 404) {
          setNotFound(true)
          return
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const next = await res.json()
        if (!active) return
        setData(next)
        setNotFound(false)
        setOffline(false)
      } catch {
        // Keep showing the last scores; the next poll may well succeed.
        if (active) setOffline(true)
      }
    }

    load()
    const interval = setInterval(load, 10000)
    return () => {
      active = false
      clearInterval(interval)
    }
  }, [slug])

  if (notFound) {
    return <Notice>This leaderboard link isn't active. Check that you have the full link, or ask the coach for a new one.</Notice>
  }
  if (!data) {
    return <Notice>{offline ? "Can't load the leaderboard right now. Trying again…" : 'Loading leaderboard…'}</Notice>
  }

  const entries = data.leaderboard || []
  const isLive = data.team_a
    ? data.thru > 0 && data.thru < data.total_holes && !data.closed_out
    : entries.some((r) => r.holes_played > 0 && r.completed === false)

  return (
    <div style={styles.wrap}>
      <div style={styles.card}>
        <div style={styles.banner}>
          <img src="/branding/assumption-seal.png" alt="" style={styles.bannerSeal} />
          <div style={styles.bannerText}>
            <div style={styles.bannerEyebrow}>ASSUMPTION GREYHOUNDS GOLF</div>
            <h1 style={styles.title}>{data.event_name}</h1>
            <div style={styles.format}>{data.format_label}</div>
          </div>
          {isLive && (
            <div style={styles.liveTag}>
              <span style={styles.liveDot} />
              LIVE
            </div>
          )}
        </div>

        {offline && <p style={styles.stale}>Connection trouble. Showing the last scores received.</p>}

        {data.not_ready ? (
          <p style={styles.message}>{data.not_ready}</p>
        ) : data.team_a ? (
          <HeadToHead data={data} />
        ) : (
          <Table data={data} />
        )}

        <div style={styles.footer}>
          <img src="/branding/ne10-logo.jpg" alt="" style={styles.footerLogo} />
          <span style={styles.footerText}>Northeast-10 Conference</span>
        </div>
      </div>
    </div>
  )
}

const styles = {
  wrap: {
    fontFamily: fonts.body,
    padding: '1.5rem 1rem',
  },
  card: {
    maxWidth: 520,
    margin: '0 auto',
    background: colors.white,
    borderRadius: '0.9rem',
    overflow: 'hidden',
    boxShadow: '0 4px 20px rgba(0,0,0,0.12)',
  },
  banner: {
    background: `linear-gradient(135deg, ${colors.primary}, ${colors.primaryDark})`,
    padding: '1.25rem 1.25rem',
    display: 'flex',
    alignItems: 'center',
    gap: '0.9rem',
    position: 'relative',
  },
  bannerSeal: { width: 48, height: 48, objectFit: 'contain', flexShrink: 0 },
  bannerText: { flex: 1, minWidth: 0 },
  bannerEyebrow: {
    color: colors.gold,
    fontSize: '0.68rem',
    fontWeight: 700,
    letterSpacing: '0.1em',
    marginBottom: '0.2rem',
  },
  title: {
    color: colors.white,
    fontFamily: fonts.heading,
    fontSize: '1.3rem',
    margin: 0,
    lineHeight: 1.2,
    overflowWrap: 'break-word',
  },
  liveTag: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.35rem',
    background: 'rgba(255,255,255,0.15)',
    color: colors.white,
    fontSize: '0.7rem',
    fontWeight: 700,
    letterSpacing: '0.08em',
    padding: '0.3rem 0.55rem',
    borderRadius: '1rem',
    flexShrink: 0,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: '50%',
    background: '#ff4d4d',
    display: 'inline-block',
    animation: 'pulse 1.5s infinite',
  },
  headerRow: {
    display: 'grid',
    padding: '0.6rem 1.1rem',
    background: colors.grayLight,
    borderBottom: `2px solid ${colors.gray}`,
    fontSize: '0.68rem',
    fontWeight: 700,
    letterSpacing: '0.08em',
    color: colors.textMuted,
  },
  right: { textAlign: 'right' },
  row: {
    display: 'grid',
    alignItems: 'center',
    padding: '0.7rem 1.1rem',
  },
  rowAlt: { background: '#f7f9fb' },
  pos: { fontWeight: 700, color: colors.textMuted, fontSize: '0.95rem' },
  nameCell: { minWidth: 0 },
  name: { display: 'block', fontWeight: 600, color: colors.black, overflowWrap: 'break-word' },
  detail: { display: 'block', fontSize: '0.78rem', color: colors.textMuted, marginTop: '0.15rem' },
  score: { fontWeight: 800, textAlign: 'right', fontSize: '1rem' },
  thru: { fontSize: '0.78rem', color: colors.textMuted, textAlign: 'right' },
  footer: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '0.5rem',
    padding: '0.9rem',
    borderTop: `1px solid ${colors.grayLight}`,
  },
  footerLogo: { height: 18, objectFit: 'contain' },
  footerText: { fontSize: '0.72rem', color: colors.textMuted, fontWeight: 600, letterSpacing: '0.04em' },
  format: { color: 'rgba(255,255,255,0.8)', fontSize: '0.8rem', marginTop: '0.25rem' },
  message: { textAlign: 'center', padding: '2rem 1.25rem', margin: 0, color: colors.textMuted },
  stale: { textAlign: 'center', padding: '0.5rem', margin: 0, fontSize: '0.8rem', color: colors.error },
  match: { padding: '1.25rem' },
  matchRow: { display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center', gap: '0.75rem' },
  matchSide: { fontWeight: 700, color: colors.primary, minWidth: 0, overflowWrap: 'break-word' },
  matchScore: { fontWeight: 800, fontSize: '1.4rem', whiteSpace: 'nowrap' },
  matchNote: { textAlign: 'center', margin: '0.6rem 0', fontSize: '0.85rem', color: colors.textMuted },
  segment: {
    display: 'flex',
    justifyContent: 'space-between',
    padding: '0.4rem 0',
    fontSize: '0.85rem',
    color: colors.textMuted,
    borderTop: `1px solid ${colors.grayLight}`,
  },
}
