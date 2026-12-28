import { formatToPar, playerStats } from '../golf.js'
import { useStore } from '../store.js'
import { Page, plural, Stats as Numbers } from '../ui.jsx'

export default function Stats() {
  const stats = playerStats(useStore().rounds)
  if (!stats.rounds) {
    return (
      <Page title="Stats">
        <p>Finish a round and your averages show up here.</p>
        <a className="primary" href="#/start">Play a round</a>
      </Page>
    )
  }

  return (
    <Page title="Stats">
      <p>From {plural(stats.rounds, 'finished round')}.</p>
      {[['18-hole rounds', stats.eighteen], ['9-hole rounds', stats.nine]].map(([title, s]) => s && (
        <section key={title}>
          <h2>{title}</h2>
          <Numbers items={[['Average', s.average], ['Avg to par', formatToPar(s.averageToPar)], ['Best', s.best]]} />
        </section>
      ))}

      <h2>Every hole</h2>
      <Numbers
        items={[
          ['Fairways', stats.fairwaysPct == null ? null : `${stats.fairwaysPct}%`],
          ['Greens', stats.greensPct == null ? null : `${stats.greensPct}%`],
          ['Putts per 18', stats.puttsPer18],
          ...stats.byPar.map((p) => [`Par ${p.par} average`, p.average]),
        ]}
      />
      <p className="muted">Holes where you skipped putts or the fairway are left out of those numbers.</p>

      <h2>Your scores</h2>
      <table className="mix">
        <tbody>
          {stats.mix.map(([label, count]) => (
            <tr key={label}><th scope="row">{label}</th><td>{count}</td><td>{Math.round((100 * count) / stats.holes)}%</td></tr>
          ))}
        </tbody>
      </table>
    </Page>
  )
}
