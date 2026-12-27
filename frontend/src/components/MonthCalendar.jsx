import { formatDay, formatTime, KINDS, toDate, todayIso, toIso } from '../scheduleApi.js'
import './MonthCalendar.css'

const LANES = 3 // event bars shown per day before "+2"

export const monthOf = (iso) => iso.slice(0, 7)

function shiftMonth(month, by) {
  const [y, m] = month.split('-').map(Number)
  return monthOf(toIso(new Date(y, m - 1 + by, 1)))
}

// Whole weeks, Sunday first, covering the month.
function weeksOf(month) {
  const [y, m] = month.split('-').map(Number)
  const lead = new Date(y, m - 1, 1).getDay()
  const weeks = Math.ceil((lead + new Date(y, m, 0).getDate()) / 7)
  return Array.from({ length: weeks }, (_, w) =>
    Array.from({ length: 7 }, (_d, d) => toIso(new Date(y, m - 1, 1 - lead + w * 7 + d))))
}

// Places one week's events in lanes so none overlap. Longer ones go first, so
// a two-day tournament stays on top as one unbroken bar.
function layOutWeek(week, items) {
  const [sunday, saturday] = [week[0], week[6]]
  const placed = items
    .filter((i) => i.start <= saturday && i.end >= sunday)
    .map((item) => ({
      item,
      from: item.start < sunday ? 0 : week.indexOf(item.start),
      to: item.end > saturday ? 6 : week.indexOf(item.end),
    }))
    .sort((a, b) => (b.to - b.from) - (a.to - a.from))
  const lanes = []
  placed.forEach((p) => {
    let lane = lanes.findIndex((l) => l.every((o) => o.to < p.from || o.from > p.to))
    if (lane < 0) lane = lanes.push([]) - 1
    lanes[lane].push(p)
    p.lane = lane
  })
  const hidden = week.map((_, d) => placed.filter((p) => p.lane >= LANES && p.from <= d && p.to >= d).length)
  return { bars: placed.filter((p) => p.lane < LANES), hidden }
}

// items: [{ key, kind, title, start, end, time, cancelled }], in the order
// they should stack within a day.
export default function MonthCalendar({ season, month, items, day, onMonth, onDay }) {
  const today = todayIso()
  const weeks = weeksOf(month)
  const kinds = Object.keys(KINDS).filter((k) =>
    items.some((i) => i.kind === k && monthOf(i.start) <= month && monthOf(i.end) >= month))

  return (
    <div>
      <div className="cal-bar">
        <button aria-label="Previous month" disabled={month <= monthOf(season.start_date)} onClick={() => onMonth(shiftMonth(month, -1))}>‹</button>
        <strong>{toDate(`${month}-01`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</strong>
        <button aria-label="Next month" disabled={month >= monthOf(season.end_date)} onClick={() => onMonth(shiftMonth(month, 1))}>›</button>
      </div>

      <div className="cal">
        <div className="cal-dow" aria-hidden="true">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <span key={d}>{d}</span>)}
        </div>
        {weeks.map((week) => {
          const { bars, hidden } = layOutWeek(week, items)
          return (
            <div className="cal-week" key={week[0]}>
              <div className="cal-days">
                {week.map((iso) => {
                  const titles = items.filter((i) => i.start <= iso && i.end >= iso).map((i) => i.title)
                  const outside = monthOf(iso) !== month
                  return (
                    <button
                      key={iso}
                      className={`cal-day${iso === today ? ' is-today' : ''}${outside ? ' is-outside' : ''}`}
                      aria-label={`${formatDay(iso, { month: 'long', day: 'numeric' })}: ${titles.join(', ') || 'nothing scheduled'}`}
                      aria-pressed={iso === day}
                      onClick={() => onDay(iso === day ? null : iso)}
                    >
                      <span>{Number(iso.slice(8))}</span>
                    </button>
                  )
                })}
              </div>
              <div className="cal-events" aria-hidden="true">
                {bars.map(({ item, from, to, lane }) => (
                  <div
                    key={item.key}
                    className={`cal-event${item.start < week[0] ? ' from-before' : ''}${item.end > week[6] ? ' goes-on' : ''}${item.cancelled ? ' is-cancelled' : ''}`}
                    style={{
                      gridRow: lane + 1, gridColumn: `${from + 1} / ${to + 2}`,
                      background: KINDS[item.kind].fill, color: KINDS[item.kind].ink,
                    }}
                  >
                    {item.title}{item.time && <time>{formatTime(item.time)}</time>}
                  </div>
                ))}
                {hidden.map((n, d) => n > 0 && (
                  <div key={d} className="cal-more" style={{ gridRow: LANES + 1, gridColumn: d + 1 }}>+{n}</div>
                ))}
              </div>
            </div>
          )
        })}
      </div>

      {kinds.length > 0 && (
        <div className="cal-key">
          {kinds.map((k) => <span key={k}><i style={{ background: KINDS[k].fill }} />{KINDS[k].label}</span>)}
        </div>
      )}
    </div>
  )
}
