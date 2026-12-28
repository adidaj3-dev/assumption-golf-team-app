import { useEffect, useState } from 'react'
import { addDays, bookingName, clock, daySlots, mondayOf, suggestedStart } from '../bay.js'
import { formatDay, formatDateRange, todayIso } from '../scheduleApi.js'
import { colors } from '../theme.js'
import { shared } from '../ui.js'

// The bay for one week: pick a day, see who has it and what is open. Used by
// the app and by the athletic department link; `api` decides which. `version`
// changes when a booking was made, so the week loads again.
export default function BayCalendar({ api, version = 0, initialDay, onOpen, onBook, canCancel, onCancel, children }) {
  const [day, setDay] = useState(initialDay || todayIso())
  const [bay, setBay] = useState(null)
  const [error, setError] = useState(null)
  const week = mondayOf(day)

  useEffect(() => {
    let active = true
    setBay(null)
    setError(null)
    api(`/sim/bay?start=${week}&days=7`)
      .then((b) => active && setBay(b))
      .catch((err) => active && setError(err.message))
    return () => { active = false }
  }, [api, week, version])

  const days = Array.from({ length: 7 }, (_, n) => addDays(week, n))
  const bookable = bay && onBook && bay.can_book
  const slots = bay ? daySlots(bay.bookings, day, bay.now) : []

  return (
    <>
      {children?.(bay)}
      <div style={styles.weekHead}>
        <button style={shared.small} onClick={() => setDay(addDays(day, -7))} aria-label="Week before">‹</button>
        <strong style={{ color: colors.primaryDark }}>{formatDateRange(week, addDays(week, 6))}</strong>
        <button style={shared.small} onClick={() => setDay(addDays(day, 7))} aria-label="Week after">›</button>
      </div>
      <div style={styles.days} role="group" aria-label="Day">
        {days.map((d) => {
          const busy = bay?.bookings.some((b) => b.start < `${addDays(d, 1)}T00:00` && b.end > `${d}T00:00`)
          const on = d === day
          return (
            <button key={d} aria-pressed={on} style={{ ...styles.day, ...(on ? shared.segmentOn : {}) }} onClick={() => setDay(d)}>
              <span style={{ fontSize: '0.78rem' }}>{formatDay(d, { weekday: 'short' })}</span>
              <strong style={{ fontSize: '1.1rem' }}>{Number(d.slice(8))}</strong>
              <span aria-hidden="true" style={{ ...styles.dot, background: busy ? 'currentColor' : 'transparent' }} />
            </button>
          )
        })}
      </div>
      <h3 style={{ margin: '1.1rem 0 0.6rem' }}>{formatDay(day, { weekday: 'long', month: 'long', day: 'numeric' })}</h3>
      {error && <p style={shared.error} role="alert">{error}</p>}
      {!bay && !error && <p style={shared.muted}>Loading…</p>}
      {bay && slots.length === 0 && <p style={shared.muted}>No bookings this day.</p>}
      {slots.map((s) => (s.open
        ? <OpenTime key={s.start} slot={s} day={day} onBook={bookable ? onBook : null} />
        : <Booking key={s.id} b={s} day={day} onOpen={onOpen} onCancel={canCancel?.(s) ? onCancel : null} />))}
    </>
  )
}

function OpenTime({ slot, day, onBook }) {
  const allDay = slot.start === `${day}T00:00` && slot.end === `${addDays(day, 1)}T00:00`
  return (
    <div style={styles.open}>
      <span>
        <strong>Open</strong> {allDay ? 'all day' : `${clock(slot.start)} – ${clock(slot.end)}`}
      </span>
      {onBook && <button style={shared.smallPrimary} onClick={() => onBook({ ...slot, start: suggestedStart(slot) })}>Book</button>}
    </div>
  )
}

function Booking({ b, day, onOpen, onCancel }) {
  const name = bookingName(b)
  const names = b.players.map((p) => p.full_name).join(', ')
  const endsLater = b.end.slice(0, 10) > day && b.end !== `${addDays(day, 1)}T00:00`
  const body = (
    <>
      <div style={shared.rowSub}>
        {b.start.slice(0, 10) < day ? `${formatDay(b.start.slice(0, 10), { weekday: 'short' })} ` : ''}
        {clock(b.start)} – {endsLater ? `${formatDay(b.end.slice(0, 10), { weekday: 'short' })} ` : ''}{clock(b.end)}
        {b.mine && <span style={styles.you}>You</span>}
      </div>
      <div style={shared.rowTitle}>{name}</div>
      {names && names !== name && <div style={shared.rowSub}>{names}</div>}
      {b.guest_name && <div style={shared.rowSub}>Athletic department</div>}
      {b.notes && <div style={{ ...shared.rowSub, whiteSpace: 'pre-wrap' }}>{b.notes}</div>}
    </>
  )
  const edge = { borderLeft: `4px solid ${b.mine ? colors.gold : colors.primary}` }
  if (b.can_edit && onOpen) return <button style={{ ...shared.link, ...edge }} onClick={() => onOpen(b)}>{body}</button>
  return (
    <div style={{ ...shared.row, ...edge }}>
      {body}
      {onCancel && <button style={{ ...shared.smallDanger, marginTop: '0.6rem' }} onClick={() => onCancel(b)}>Cancel my booking</button>}
    </div>
  )
}

const styles = {
  weekHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '0.75rem 0 0.6rem' },
  days: { display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: '0.25rem' },
  day: {
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.1rem', minHeight: 62, padding: '0.45rem 0',
    border: 'none', borderRadius: '0.7rem', background: colors.grayLight, color: colors.primary,
  },
  dot: { width: 6, height: 6, borderRadius: '50%' },
  open: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', minHeight: 56,
    padding: '0.4rem 0.5rem 0.4rem 1rem', marginBottom: '0.6rem', border: `1px dashed ${colors.gray}`,
    borderRadius: '0.9rem', color: colors.primaryDark,
  },
  you: { marginLeft: '0.5rem', padding: '0.1rem 0.5rem', borderRadius: '1rem', background: colors.gold, color: colors.black, fontWeight: 700 },
}
