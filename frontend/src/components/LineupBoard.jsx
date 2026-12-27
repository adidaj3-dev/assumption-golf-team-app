import { Fragment } from 'react'
import { colors } from '../theme.js'

export function formatToPar(n) {
  if (n == null) return '—'
  if (n === 0) return 'E'
  return n > 0 ? `+${n}` : `${n}`
}

// A lineup in order, with the cut line drawn after the last player who
// travels. renderExtra(entry) adds content under a row (the coach's tournament
// score form); renderActions(entry) replaces the score on the right.
export function LineupBoard({ entries, cutLine, renderExtra, renderActions }) {
  return (
    <div>
      {entries.map((e, i) => {
        const below = e.slot > cutLine
        const firstBelow = below && (i === 0 || entries[i - 1].slot <= cutLine)
        const starting = e.category === 'Starting Lineup'
        return (
          <Fragment key={e.player_id}>
            {firstBelow && <div style={styles.cutLine}>CUT LINE</div>}
            <div style={{ ...styles.card, ...(starting ? styles.cardStarting : {}), ...(below ? styles.cardBelow : {}) }}>
              <div style={styles.row}>
                <div style={{ ...styles.badge, ...(starting ? {} : below ? styles.badgeBelow : styles.badgeIndividual) }}>{e.slot}</div>
                <div style={styles.nameCol}>
                  <div style={styles.name}>{e.full_name}</div>
                  <div style={styles.category}>{e.category}</div>
                </div>
                {renderActions ? renderActions(e, i) : (
                  <div style={styles.score}>
                    {formatToPar(e.qualifier_to_par)}
                    <div style={styles.scoreLabel}>qualifier</div>
                  </div>
                )}
              </div>
              {renderExtra && renderExtra(e)}
            </div>
          </Fragment>
        )
      })}
    </div>
  )
}

// Every qualifier score behind the lineup, with ties called out.
export function QualifierResults({ lineup }) {
  if (!lineup.qualifier_start) return null
  const needed = lineup.qualifier_rounds
  const played = lineup.qualifier.filter((p) => p.rank)
  const waiting = lineup.qualifier.filter((p) => !p.rank)
  return (
    <div>
      <h3 style={styles.heading}>Qualifier results</h3>
      <p style={styles.muted}>
        {formatDates(lineup.qualifier_start, lineup.qualifier_end)} · {needed === 1 ? '1 round' : `total of ${needed} rounds`}
      </p>
      {played.length === 0 && <p style={styles.muted}>No signed qualifier cards yet.</p>}
      {played.map((p) => (
        <div key={p.player_id} style={styles.resultRow}>
          <span style={styles.resultRank}>{p.rank}</span>
          <span style={styles.nameCol}>
            {p.full_name}
            <span style={styles.resultDetail}>
              {p.rounds.map((r) => r.strokes).join(' + ')}
              {p.rounds.length < needed && ` · ${p.rounds.length} of ${needed} rounds`}
              {p.tiebreak === 'scorecard' && ' · tie, placed by scorecard'}
            </span>
            {p.tiebreak === 'coach' && <span style={styles.tied}>Still tied. Coach decides the order.</span>}
          </span>
          <strong style={styles.resultScore}>{formatToPar(p.to_par)}</strong>
        </div>
      ))}
      {waiting.length > 0 && (
        <p style={styles.muted}>No score yet: {waiting.map((p) => p.full_name).join(', ')}</p>
      )}
    </div>
  )
}

export function formatDates(start, end) {
  // Built from parts, because new Date('2026-09-05') is the day before in US time zones.
  const show = (iso) => {
    const [y, m, d] = iso.split('-').map(Number)
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  }
  return start === end ? show(start) : `${show(start)} – ${show(end)}`
}

const styles = {
  card: { background: colors.grayLight, borderRadius: '0.6rem', padding: '0.75rem 0.9rem', marginTop: '0.5rem' },
  cardStarting: { background: '#e0ebf5' },
  cardBelow: { background: '#f7f7f7' },
  row: { display: 'flex', alignItems: 'center', gap: '0.75rem' },
  badge: {
    width: '2rem', height: '2rem', borderRadius: '50%', flexShrink: 0, background: colors.primary, color: 'white',
    display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold',
  },
  badgeIndividual: { background: 'white', color: colors.primary, border: `2px solid ${colors.primary}`, boxSizing: 'border-box' },
  badgeBelow: { background: colors.gray, color: colors.black },
  nameCol: { flex: 1, minWidth: 0 },
  name: { fontWeight: 600 },
  category: { fontSize: '0.8rem', color: colors.textMuted, marginTop: '0.1rem' },
  score: { fontWeight: 'bold', fontSize: '1.1rem', color: colors.primary, textAlign: 'right' },
  scoreLabel: { fontSize: '0.7rem', fontWeight: 400, color: colors.textMuted },
  cutLine: {
    margin: '0.9rem 0 0.75rem', paddingTop: '0.3rem', borderTop: `2px dashed ${colors.error}`, color: colors.error,
    textAlign: 'center', fontSize: '0.75rem', fontWeight: 'bold', letterSpacing: '0.08em',
  },
  heading: { marginTop: '1.75rem', marginBottom: '0.25rem', color: colors.primary },
  muted: { color: colors.textMuted, fontSize: '0.9rem', margin: '0.25rem 0 0.5rem' },
  resultRow: { display: 'flex', gap: '0.75rem', alignItems: 'baseline', padding: '0.5rem 0', borderBottom: `1px solid ${colors.grayLight}` },
  resultRank: { width: '1.5rem', color: colors.textMuted },
  resultDetail: { display: 'block', fontSize: '0.8rem', color: colors.textMuted },
  tied: { display: 'block', fontSize: '0.8rem', color: colors.error, fontWeight: 600 },
  resultScore: { color: colors.primary },
}
