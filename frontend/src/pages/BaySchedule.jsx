import { useEffect, useState } from 'react'
import { api } from '../api.js'
import { addDays, endStamp } from '../bay.js'
import BayCalendar from '../components/BayCalendar.jsx'
import { Choice, Field, FormActions, ui } from '../components/scheduleUi.jsx'
import { formatDay } from '../scheduleApi.js'
import { colors } from '../theme.js'
import { shared } from '../ui.js'

// Who has the sim bay. The coach sets the schedule and opens booking; after
// that everyone on the teams can take the open time.
export default function BaySchedule({ player, go }) {
  const isCoach = player.role === 'coach'
  const [form, setForm] = useState(null) // null, { slot } for a new booking, or { booking } to change one
  const [day, setDay] = useState(undefined)
  const [version, setVersion] = useState(0)

  if (form) {
    return (
      <BookingForm
        {...form} player={player} onCancel={() => setForm(null)}
        onSaved={() => { setForm(null); setVersion((v) => v + 1) }}
      />
    )
  }
  const open = (next, stamp) => { setDay(stamp.slice(0, 10)); setForm(next) }
  return (
    <div style={ui.page}>
      <h2 style={ui.heading}>Bay schedule</h2>
      <BayCalendar
        api={api} version={version} initialDay={day}
        onBook={(slot) => open({ slot }, slot.start)}
        onOpen={(booking) => open({ booking }, booking.start)}
      >
        {(bay) => bay && (
          <p style={{ ...shared.lead, margin: 0 }}>
            {bay.open_through
              ? `Booking is open through ${formatDay(bay.open_through)}. ${isCoach ? '' : 'Take any open time, as long as you like.'}`
              : isCoach ? 'Only you can book right now. ' : "The coach hasn't opened booking yet. You can book open times once they do."}
            {isCoach && <button style={{ ...shared.textButton, marginLeft: '0.4rem' }} onClick={() => go('winter-settings')}>
              {bay.open_through ? 'Change' : 'Open booking'}
            </button>}
          </p>
        )}
      </BayCalendar>
    </div>
  )
}

const TEAM_CHOICES = [
  { value: null, label: 'Players' },
  { value: 'men', label: 'Men' },
  { value: 'women', label: 'Women' },
  { value: 'all', label: 'Both' },
]

// An open slot can be most of a day, so suggest one hour of it.
function firstHour(slot) {
  const [h, m] = slot.start.slice(11).split(':').map(Number)
  const later = `${slot.start.slice(0, 11)}${String(h + 1).padStart(2, '0')}:${String(m).padStart(2, '0')}`
  return h < 23 && later < slot.end ? later : slot.end
}

function BookingForm({ slot, booking, player, onSaved, onCancel }) {
  const isCoach = player.role === 'coach'
  const [roster, setRoster] = useState(null)
  const [form, setForm] = useState(() => {
    const from = booking || { start: slot.start, end: firstHour(slot), players: isCoach ? [] : [{ id: player.id }] }
    return {
      day: from.start.slice(0, 10), start: from.start.slice(11), end: from.end.slice(11),
      ids: from.players.map((p) => p.id), team: from.team || null, title: from.title || '', notes: from.notes || '',
    }
  })
  const [repeatUntil, setRepeatUntil] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })

  useEffect(() => {
    api('/team/players').then((all) => setRoster(all.filter((p) => p.role !== 'coach'))).catch((err) => setError(err.message))
  }, [])

  async function run(request) {
    setSaving(true)
    setError(null)
    try {
      await request()
      onSaved()
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  function submit(e) {
    e.preventDefault()
    const body = {
      start: `${form.day}T${form.start}`,
      end: endStamp(form.day, form.start, form.end),
      player_ids: form.team ? [] : form.ids,
      team: form.team,
      title: form.title.trim() || null,
      notes: form.notes.trim() || null,
      repeat_until: !booking && repeatUntil ? repeatUntil : null,
    }
    run(() => (booking
      ? api(`/sim/bay/${booking.id}`, { method: 'PUT', body })
      : api('/sim/bay', { method: 'POST', body })))
  }

  function remove(following) {
    const question = following ? 'Cancel this booking and every later one in the weekly set?' : 'Cancel this booking?'
    if (window.confirm(question)) run(() => api(`/sim/bay/${booking.id}?following=${following}`, { method: 'DELETE' }))
  }

  const toggle = (id) => setForm({ ...form, ids: form.ids.includes(id) ? form.ids.filter((i) => i !== id) : [...form.ids, id] })
  const overnight = form.start && form.end && form.end <= form.start

  return (
    <form style={ui.page} onSubmit={submit}>
      <h2>{booking ? 'Change booking' : 'Book the bay'}</h2>
      <Field label="Day"><input type="date" style={ui.input} value={form.day} onChange={set('day')} required /></Field>
      <div style={ui.pair}>
        <Field label="From"><input type="time" style={ui.input} value={form.start} onChange={set('start')} required /></Field>
        <Field label="To"><input type="time" style={ui.input} value={form.end} onChange={set('end')} required /></Field>
      </div>
      {overnight && <p style={ui.muted}>Ends {formatDay(addDays(form.day, 1))}.</p>}

      {booking?.guest_name ? <p style={ui.muted}>Booked by {booking.guest_name} from the athletic department.</p> : (
        <div style={ui.field}>
          <span style={ui.fieldLabel}>Who's in the bay</span>
          {isCoach && <Choice label="Who" options={TEAM_CHOICES} value={form.team} onChange={(team) => setForm({ ...form, team })} />}
          {!form.team && (
            <div style={styles.people}>
              {!roster && !error && <span style={ui.muted}>Loading…</span>}
              {roster?.map((p) => {
                const on = form.ids.includes(p.id)
                return (
                  <button key={p.id} type="button" aria-pressed={on} style={{ ...styles.person, ...(on ? shared.segmentOn : {}) }} onClick={() => toggle(p.id)}>
                    {p.full_name}{p.id === player.id ? ' (me)' : ''}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}
      {isCoach && !booking?.guest_name && (
        <Field label="Group name (optional)">
          <input style={ui.input} value={form.title} onChange={set('title')} maxLength={80} placeholder="e.g. Short game group" />
        </Field>
      )}
      <Field label="Note (optional)"><input style={ui.input} value={form.notes} onChange={set('notes')} maxLength={500} /></Field>
      {isCoach && !booking && (
        <Field label="Repeat every week until (optional)">
          <input type="date" style={ui.input} value={repeatUntil} min={form.day} onChange={(e) => setRepeatUntil(e.target.value)} />
        </Field>
      )}
      {booking?.repeats && <p style={ui.muted}>This is part of a weekly set. Changes here only affect this one.</p>}
      {error && <p style={ui.error} role="alert">{error}</p>}
      <FormActions saving={saving} saveLabel={booking ? 'Save changes' : 'Book it'} onCancel={onCancel} />
      {booking && (
        <div style={{ marginTop: '0.75rem', display: 'flex', flexWrap: 'wrap', gap: '0 1.25rem' }}>
          <button type="button" style={ui.dangerBtn} disabled={saving} onClick={() => remove(false)}>Cancel this booking</button>
          {booking.repeats && (
            <button type="button" style={ui.dangerBtn} disabled={saving} onClick={() => remove(true)}>Cancel this and later ones</button>
          )}
        </div>
      )}
    </form>
  )
}

const styles = {
  people: { display: 'flex', flexWrap: 'wrap', gap: '0.4rem' },
  person: {
    minHeight: 44, padding: '0 0.85rem', border: 'none', borderRadius: '0.7rem',
    background: colors.grayLight, color: colors.primaryDark, fontSize: '0.95rem', fontWeight: 600,
  },
}
