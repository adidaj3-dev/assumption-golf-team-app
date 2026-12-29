import { useState } from 'react'
import { colors } from '../theme.js'
import { EVENT_KINDS, formatDay, send, toDate, todayIso } from '../scheduleApi.js'
import { Choice, Field, FormActions, ui } from './scheduleUi.jsx'

// Forms for the season calendar. Captains only ever get the event form.

function useSave(onSaved) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  async function save(request) {
    setSaving(true)
    setError(null)
    try {
      onSaved(await request())
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }
  return { saving, error, save }
}

const numberOrNull = (v) => (v === '' || v == null ? null : Number(v))
const textOrNull = (v) => v?.trim() || null

function defaultDay(season, day) {
  const wanted = day || todayIso()
  return wanted >= season.start_date && wanted <= season.end_date ? wanted : season.start_date
}

const TEAMS = [{ value: 'men', label: 'Men' }, { value: 'women', label: 'Women' }]

export function TournamentForm({ season, tournament, team, day, onSaved, onCancel }) {
  const [form, setForm] = useState(() => tournament || {
    team: team === 'women' ? 'women' : 'men', name: '', host: '', course_name: '', course_par: '', course_rating: '',
    location: '', start_date: defaultDay(season, day), end_date: '', status: 'scheduled', notes: '',
  })
  const { saving, error, save } = useSave(onSaved)
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })

  function submit(e) {
    e.preventDefault()
    const body = {
      season_id: season.id,
      team: form.team,
      name: form.name.trim(),
      host: textOrNull(form.host),
      course_name: textOrNull(form.course_name),
      course_par: numberOrNull(form.course_par),
      course_rating: numberOrNull(form.course_rating),
      location: textOrNull(form.location),
      start_date: form.start_date,
      end_date: form.end_date || null,
      status: form.status,
      notes: textOrNull(form.notes),
    }
    save(() => (tournament
      ? send('PUT', `/schedule/tournaments/${tournament.id}`, body)
      : send('POST', '/schedule/tournaments', body)))
  }

  return (
    <form style={ui.page} onSubmit={submit}>
      <h2>{tournament ? 'Edit tournament' : `Add a ${season.name} tournament`}</h2>
      <Choice label="Team" options={TEAMS} value={form.team} onChange={(v) => setForm({ ...form, team: v })} />
      <Field label="Tournament name"><input style={ui.input} value={form.name} onChange={set('name')} required /></Field>
      <div style={ui.pair}>
        <Field label="First day">
          <input type="date" style={ui.input} value={form.start_date} min={season.start_date} max={season.end_date} onChange={set('start_date')} required />
        </Field>
        <Field label="Last day">
          <input type="date" style={ui.input} value={form.end_date || ''} min={form.start_date} max={season.end_date} onChange={set('end_date')} />
        </Field>
      </div>
      <Field label="Course"><input style={ui.input} value={form.course_name || ''} onChange={set('course_name')} /></Field>
      <div style={ui.pair}>
        <Field label="City"><input style={ui.input} value={form.location || ''} onChange={set('location')} /></Field>
        <Field label="Course par"><input type="number" inputMode="numeric" min="27" max="80" style={ui.input} value={form.course_par ?? ''} onChange={set('course_par')} /></Field>
      </div>
      <div style={ui.pair}>
        <Field label="Host school"><input style={ui.input} value={form.host || ''} onChange={set('host')} /></Field>
        <Field label="Course rating"><input type="number" inputMode="decimal" min="50" max="90" step="0.1" style={ui.input} value={form.course_rating ?? ''} onChange={set('course_rating')} placeholder="Optional" /></Field>
      </div>
      <Field label="Notes for the team"><textarea rows={3} style={ui.input} value={form.notes || ''} onChange={set('notes')} /></Field>
      {tournament && (
        <Field label="Status">
          <select style={ui.input} value={form.status} onChange={set('status')}>
            <option value="scheduled">On the schedule</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </Field>
      )}
      {error && <p style={ui.error} role="alert">{error}</p>}
      <FormActions saving={saving} saveLabel={tournament ? 'Save changes' : 'Add tournament'} onCancel={onCancel} />
    </form>
  )
}

export function ResultForm({ tournament, onSaved, onCancel }) {
  const [form, setForm] = useState(tournament)
  const { saving, error, save } = useSave(onSaved)
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })

  function submit(e) {
    e.preventDefault()
    save(() => send('PUT', `/schedule/tournaments/${tournament.id}/result`, {
      finish_position: numberOrNull(form.finish_position),
      finish_tied: form.finish_tied,
      field_size: numberOrNull(form.field_size),
      team_to_par: numberOrNull(form.team_to_par),
      team_strokes: numberOrNull(form.team_strokes),
      result_notes: textOrNull(form.result_notes),
      recap_url: textOrNull(form.recap_url),
      results_url: textOrNull(form.results_url),
    }))
  }

  return (
    <form style={ui.page} onSubmit={submit}>
      <h2>Result: {tournament.name}</h2>
      <p style={ui.muted}>Fill in what you have. Leave the rest blank.</p>
      <div style={ui.pair}>
        <Field label="Finish"><input type="number" inputMode="numeric" min="1" style={ui.input} value={form.finish_position ?? ''} onChange={set('finish_position')} /></Field>
        <Field label="Teams in the field"><input type="number" inputMode="numeric" min="1" style={ui.input} value={form.field_size ?? ''} onChange={set('field_size')} /></Field>
      </div>
      <label style={{ ...ui.field, display: 'flex', alignItems: 'center', gap: '0.6rem', minHeight: 44 }}>
        <input type="checkbox" style={{ width: 20, height: 20 }} checked={form.finish_tied} onChange={(e) => setForm({ ...form, finish_tied: e.target.checked })} />
        Tied for that place
      </label>
      <div style={ui.pair}>
        <Field label="Team score"><input type="number" inputMode="numeric" min="1" style={ui.input} value={form.team_strokes ?? ''} onChange={set('team_strokes')} /></Field>
        <Field label="Team to par"><input type="number" style={ui.input} value={form.team_to_par ?? ''} onChange={set('team_to_par')} placeholder="e.g. 9 or -4" /></Field>
      </div>
      <Field label="Notes"><textarea rows={3} style={ui.input} value={form.result_notes || ''} onChange={set('result_notes')} /></Field>
      <Field label="Recap link"><input type="url" style={ui.input} value={form.recap_url || ''} onChange={set('recap_url')} placeholder="https://" /></Field>
      <Field label="Full results link"><input type="url" style={ui.input} value={form.results_url || ''} onChange={set('results_url')} placeholder="https://" /></Field>
      {error && <p style={ui.error} role="alert">{error}</p>}
      <FormActions saving={saving} saveLabel="Save result" onCancel={onCancel} />
    </form>
  )
}

// Backend numbering: 0 = Monday.
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const weekdayOf = (iso) => (toDate(iso).getDay() + 6) % 7

export function EventForm({ season, event, player, team, day, onSaved, onCancel }) {
  const [form, setForm] = useState(() => event || {
    kind: 'practice', team: team || 'all', title: EVENT_KINDS.practice.label, start_date: defaultDay(season, day),
    end_date: '', start_time: '', end_time: '', location: '', notes: '',
  })
  const [weekdays, setWeekdays] = useState([])
  const [repeatUntil, setRepeatUntil] = useState(season.end_date)
  const [following, setFollowing] = useState(false)
  const { saving, error, save } = useSave(onSaved)
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })
  const repeats = weekdays.length > 0
  const canDelete = event && (player.role === 'coach' || event.created_by === player.id)

  // The name follows the type until someone types their own.
  function pickKind(kind) {
    const untouched = !form.title.trim() || form.title === EVENT_KINDS[form.kind].label
    setForm({ ...form, kind, title: untouched && kind !== 'other' ? EVENT_KINDS[kind].label : untouched ? '' : form.title })
  }

  // Moving a one-day event keeps it one day; a longer one never ends early.
  function pickStart(e) {
    const start = e.target.value
    const oneDay = !form.end_date || form.end_date === form.start_date
    setForm({ ...form, start_date: start, end_date: oneDay ? '' : form.end_date < start ? start : form.end_date })
  }

  function toggleDay(n) {
    setWeekdays((prev) => (prev.includes(n) ? prev.filter((d) => d !== n) : [...prev, n]))
  }

  function submit(e) {
    e.preventDefault()
    const body = {
      kind: form.kind,
      team: form.team,
      title: form.title.trim(),
      start_date: form.start_date,
      end_date: repeats ? null : form.end_date || null,
      start_time: form.start_time || null,
      end_time: form.end_time || null,
      location: textOrNull(form.location),
      notes: textOrNull(form.notes),
    }
    save(() => (event
      ? send('PUT', `/calendar-events/${event.id}`, { ...body, following })
      : send('POST', '/calendar-events', { ...body, season_id: season.id, weekdays, repeat_until: repeats ? repeatUntil : null })))
  }

  function remove(all) {
    const question = all ? `Delete this ${event.title} and every later one in the weekly set?` : `Delete ${event.title}?`
    if (window.confirm(question)) save(() => send('DELETE', `/calendar-events/${event.id}?following=${all}`))
  }

  const skipsFirstDay = repeats && form.start_date && !weekdays.includes(weekdayOf(form.start_date))

  return (
    <form style={ui.page} onSubmit={submit}>
      <h2>{event ? 'Edit event' : 'Add an event'}</h2>
      <div style={styles.kinds} role="group" aria-label="Type">
        {Object.entries(EVENT_KINDS).map(([kind, k]) => (
          <button
            key={kind} type="button" aria-pressed={form.kind === kind} onClick={() => pickKind(kind)}
            style={{ ...styles.kind, ...(form.kind === kind ? { background: k.fill, color: k.ink, border: `1px solid ${k.ink}` } : {}) }}
          >
            {k.label}
          </button>
        ))}
      </div>
      <Field label="Name"><input style={ui.input} value={form.title} onChange={set('title')} required /></Field>
      <div style={ui.field}>
        <Choice
          label="Team"
          options={[{ value: 'all', label: 'Both teams' }, ...TEAMS]}
          value={form.team}
          onChange={(v) => setForm({ ...form, team: v })}
        />
      </div>
      <div style={repeats ? undefined : ui.pair}>
        <Field label={repeats ? 'Starting' : 'First day'}>
          <input type="date" style={ui.input} value={form.start_date} min={season.start_date} max={season.end_date} onChange={pickStart} required />
        </Field>
        {!repeats && (
          <Field label="Last day">
            <input type="date" style={ui.input} value={form.end_date || ''} min={form.start_date} max={season.end_date} onChange={set('end_date')} />
          </Field>
        )}
      </div>
      <div style={ui.pair}>
        <Field label="Start time"><input type="time" style={ui.input} value={form.start_time || ''} onChange={set('start_time')} /></Field>
        <Field label="End time"><input type="time" style={ui.input} value={form.end_time || ''} onChange={set('end_time')} /></Field>
      </div>
      {!event && (
        <>
          <div style={ui.field}>
            <span style={ui.fieldLabel}>Repeat every week on</span>
            <div style={styles.weekdays}>
              {WEEKDAYS.map((label, n) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={weekdays.includes(n)}
                  style={{ ...styles.weekday, ...(weekdays.includes(n) ? styles.weekdayOn : {}) }}
                  onClick={() => toggleDay(n)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {repeats && (
            <Field label="Until">
              <input type="date" style={ui.input} value={repeatUntil} min={form.start_date} max={season.end_date} onChange={(e) => setRepeatUntil(e.target.value)} required />
            </Field>
          )}
          {skipsFirstDay && (
            <p style={ui.muted}>
              {formatDay(form.start_date)} isn't one of the days you picked, so the first one will be on the next day that is.
            </p>
          )}
        </>
      )}
      <Field label="Location"><input style={ui.input} value={form.location || ''} onChange={set('location')} /></Field>
      <Field label="Notes for the team"><textarea rows={3} style={ui.input} value={form.notes || ''} onChange={set('notes')} /></Field>
      {event?.series_id && (
        <label style={styles.check}>
          <input type="checkbox" style={styles.box} checked={following} onChange={(e) => setFollowing(e.target.checked)} />
          Also change the later ones in this weekly set
        </label>
      )}
      {error && <p style={ui.error} role="alert">{error}</p>}
      <FormActions saving={saving} saveLabel={event ? 'Save changes' : repeats ? 'Add events' : 'Add event'} onCancel={onCancel} />
      {canDelete && (
        <div style={{ marginTop: '0.75rem', display: 'flex', flexWrap: 'wrap', gap: '0 1.25rem' }}>
          <button type="button" style={ui.dangerBtn} disabled={saving} onClick={() => remove(false)}>Delete this event</button>
          {event.series_id && (
            <button type="button" style={ui.dangerBtn} disabled={saving} onClick={() => remove(true)}>Delete this and later ones</button>
          )}
        </div>
      )}
    </form>
  )
}

export function SeasonForm({ season, kind = 'fall', onSaved, onCancel }) {
  const [form, setForm] = useState(season || { kind, name: '', start_date: '', end_date: '' })
  const { saving, error, save } = useSave(onSaved)
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })

  function submit(e) {
    e.preventDefault()
    const body = { kind: form.kind, name: form.name.trim(), start_date: form.start_date, end_date: form.end_date }
    save(() => (season ? send('PUT', `/seasons/${season.id}`, body) : send('POST', '/seasons', body)))
  }

  return (
    <form style={ui.page} onSubmit={submit}>
      <h2>{season ? `${season.name} dates` : 'Add a season'}</h2>
      {!season && (
        <Choice
          label="Season"
          options={[{ value: 'fall', label: 'Fall' }, { value: 'winter', label: 'Off Season' }, { value: 'spring', label: 'Spring' }]}
          value={form.kind}
          onChange={(v) => setForm({ ...form, kind: v })}
        />
      )}
      <Field label="Name"><input style={ui.input} value={form.name} onChange={set('name')} placeholder="e.g. Fall 2027" required /></Field>
      <div style={ui.pair}>
        <Field label="First day"><input type="date" style={ui.input} value={form.start_date} onChange={set('start_date')} required /></Field>
        <Field label="Last day"><input type="date" style={ui.input} value={form.end_date} min={form.start_date} onChange={set('end_date')} required /></Field>
      </div>
      {error && <p style={ui.error} role="alert">{error}</p>}
      <FormActions saving={saving} saveLabel="Save season" onCancel={onCancel} />
    </form>
  )
}

const styles = {
  kinds: { display: 'flex', flexWrap: 'wrap', gap: '0.4rem' },
  kind: { minHeight: 44, padding: '0 0.85rem', border: `1px solid ${colors.gray}`, borderRadius: '0.7rem', background: colors.white, color: colors.primaryDark, fontSize: '0.92rem', fontWeight: 600 },
  check: { display: 'flex', alignItems: 'center', gap: '0.6rem', minHeight: 44, marginTop: '0.9rem' },
  box: { width: 20, height: 20 },
  weekdays: { display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '0.3rem' },
  weekday: {
    minHeight: 44,
    padding: 0,
    border: `1px solid ${colors.gray}`,
    borderRadius: '0.5rem',
    background: colors.white,
    color: colors.black,
    fontSize: '0.82rem',
    fontWeight: 600,
  },
  weekdayOn: { background: colors.primary, borderColor: colors.primary, color: colors.white },
}
