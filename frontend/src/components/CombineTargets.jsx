import { shared } from '../ui.js'

const DIVISIONS = ['D3', 'D2', 'D1']

// A level number, such as "74 points · D2 lineup level". Nothing for the few combines without levels.
export function LevelLine({ result, children }) {
  if (result.level_points == null) return null
  return (
    <div style={{ ...shared.rowTitle, marginTop: '0.6rem' }}>
      {result.level_points} level points · {result.level}
      {children && <div style={{ ...shared.rowSub, fontWeight: 400 }}>{children}</div>}
    </div>
  )
}

// The score each level needs. `standards` has one team's targets, or both.
export default function CombineTargets({ combine, team, unit = '' }) {
  const { standards, benchmarks } = combine
  if (!standards) {
    return benchmarks.map((b) => (
      <div key={b.level} style={styles.old}><span>{b.level}</span><span>{b.range}{unit}</span></div>
    ))
  }
  const teams = standards[team] ? [team] : Object.keys(standards)
  return teams.map((t) => {
    const places = standards[t].every((s) => Number.isInteger(s.score)) ? 0 : 1
    const score = (level, spot) => standards[t].find((s) => s.level === level && s.for === spot).score.toFixed(places)
    return (
      <table key={t} style={styles.table}>
        <thead>
          <tr>
            <th scope="col" style={styles.left}>{t === 'women' ? 'Women' : 'Men'}</th>
            <th scope="col" style={styles.cell}>Make the team</th>
            <th scope="col" style={styles.cell}>Make the lineup</th>
          </tr>
        </thead>
        <tbody>
          {DIVISIONS.map((d) => (
            <tr key={d}>
              <th scope="row" style={styles.left}>{d}</th>
              <td style={styles.cell}>{score(d, 'team')}</td>
              <td style={styles.cell}>{score(d, 'lineup')}</td>
            </tr>
          ))}
          <tr>
            <th scope="row" style={styles.left}>{t === 'women' ? 'LPGA average' : 'PGA Tour average'}</th>
            <td style={styles.cell} colSpan={2}>{score('Tour', null)}</td>
          </tr>
        </tbody>
      </table>
    )
  })
}

const line = { padding: '0.45rem 0.25rem', borderBottom: '1px solid rgba(127,127,127,0.25)', fontSize: '0.9rem' }
const styles = {
  table: { width: '100%', borderCollapse: 'collapse', margin: '0.4rem 0 0.8rem' },
  left: { ...line, textAlign: 'left', fontWeight: 650 },
  cell: { ...line, textAlign: 'center', fontVariantNumeric: 'tabular-nums' },
  old: { display: 'flex', justifyContent: 'space-between', padding: '0.4rem 0' },
}
