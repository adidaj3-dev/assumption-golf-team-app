import { shared } from '../ui.js'

const DIVISIONS = ['D3', 'D2', 'D1']

// A level number, such as "74 level points · D2 lineup level". Nothing for someone not on a team.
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
// `signed` is for scores against par or the course rating.
export default function CombineTargets({ combine, team, signed }) {
  const { standards } = combine
  const teams = standards[team] ? [team] : Object.keys(standards)
  return teams.map((t) => {
    const places = Math.max(...standards[t].map((s) => (String(s.score).split('.')[1] || '').length))
    const score = (level, spot) => {
      const value = standards[t].find((s) => s.level === level && s.for === spot).score
      return `${signed && value > 0 ? '+' : ''}${value.toFixed(places)}`
    }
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
}
