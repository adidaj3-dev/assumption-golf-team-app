import { toDate, toIso } from './scheduleApi.js'

// Bay times are campus times written "2027-01-12T18:00", so they can be
// compared as plain text and never shift with the phone's own time zone.

export function addDays(iso, n) {
  const d = toDate(iso)
  return toIso(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n))
}

export const mondayOf = (iso) => addDays(iso, -((toDate(iso).getDay() + 6) % 7))

export function clock(stamp) {
  const [h, m] = stamp.slice(11, 16).split(':').map(Number)
  if (m === 0 && h === 0) return 'midnight'
  if (m === 0 && h === 12) return 'noon'
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`
}

const halfHourBefore = (stamp) => `${stamp.slice(0, 14)}${stamp.slice(14, 16) < '30' ? '00' : '30'}`

// One day as a list of bookings with the open time between them. Time that
// has already gone by isn't offered.
export function daySlots(bookings, day, now) {
  const dayStart = `${day}T00:00`
  const dayEnd = `${addDays(day, 1)}T00:00`
  const slots = []
  let from = dayStart
  const addOpen = (to) => {
    const recent = halfHourBefore(now)
    const start = from < recent ? recent : from
    if (start < to && to > now) slots.push({ open: true, start, end: to })
  }
  for (const b of bookings.filter((x) => x.start < dayEnd && x.end > dayStart)) {
    addOpen(b.start)
    slots.push(b)
    if (b.end > from) from = b.end
  }
  addOpen(dayEnd)
  return slots
}

// What the form suggests for an open slot. A day that is open from midnight
// starts at 8 AM, since that is likelier than the middle of the night.
export function suggestedStart(slot) {
  const morning = `${slot.start.slice(0, 10)}T08:00`
  return slot.start.endsWith('T00:00') && morning < slot.end ? morning : slot.start
}

// "19:00" to "01:00" runs past midnight, so the end is on the next day.
export const endStamp = (day, start, end) => `${end > start ? day : addDays(day, 1)}T${end}`

export const bookingName = (b) =>
  b.title || b.guest_name || { men: "Men's team", women: "Women's team", all: 'Both teams' }[b.team]
  || b.players.map((p) => p.full_name).join(', ') || 'Booked'
