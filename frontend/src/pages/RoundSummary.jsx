import { shared } from '../ui.js'

export default function RoundSummary({ summary, isTurn, onContinue }) {
  const scoresOnly = summary.round_type === 'qualifier'
  return (
    <div style={styles.page}>
      <h2>{isTurn ? 'Turn — Through 9' : 'Round Complete'}</h2>

      <div style={styles.grid}>
        <StatCard label="Score" value={formatToPar(summary.score_to_par)} />
        <StatCard label="Strokes" value={summary.total_strokes} />
        {!scoresOnly && <StatCard label="Putts" value={summary.putts ?? '—'} />}
        {!scoresOnly && <StatCard label="GIR" value={summary.gir_total ? `${summary.gir_count}/${summary.gir_total}` : '—'} />}
        {!scoresOnly && summary.fairway_count !== null && (
          <StatCard label="Fairways" value={summary.fairway_pct != null ? `${summary.fairway_count} (${summary.fairway_pct}%)` : '—'} />
        )}
      </div>

      <button style={styles.button} onClick={onContinue}>
        {isTurn ? 'Continue to Back 9' : 'Done'}
      </button>
    </div>
  )
}

function StatCard({ label, value }) {
  return (
    <div style={styles.card}>
      <div style={styles.cardValue}>{value}</div>
      <div style={styles.cardLabel}>{label}</div>
    </div>
  )
}

function formatToPar(n) {
  if (n === 0) return 'E'
  return n > 0 ? `+${n}` : `${n}`
}

const styles = {
  page: shared.page,
  grid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginTop: '1.5rem' },
  card: shared.stat,
  cardValue: shared.statValue,
  cardLabel: shared.statLabel,
  button: shared.primary,
}
