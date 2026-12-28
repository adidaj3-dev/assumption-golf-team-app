import { useEffect, useRef, useState } from 'react'
import { api } from '../api.js'
import {
  FORMAT_LABELS, formatDateRange, formatDay, formatTimeRange, KINDS, TEAM_LABELS, todayIso, useSeason,
} from '../scheduleApi.js'
import MonthCalendar, { monthOf } from '../components/MonthCalendar.jsx'
import { Choice, SeasonPicker, TEAM_FILTERS, ui } from '../components/scheduleUi.jsx'
import { EventForm, SeasonForm, TournamentForm } from '../components/ScheduleForms.jsx'
import ScheduleTournament, { TournamentCard } from '../components/ScheduleTournament.jsx'

// Everything on the calendar in one shape, in the order it stacks in a day:
// tournaments, team events, then the rest by start time.
function calendarItems(calendar, team) {
  // With both teams showing, say whose it is: "M Northeast 10 Championship".
  const name = (row, title) => (team === 'all' && row.team !== 'all' ? `${row.team === 'men' ? 'M' : 'W'} ${title}` : title)
  const forTeam = (row) => team === 'all' || row.team === team || row.team === 'all'
  return [
    ...calendar.tournaments.filter(forTeam).map((t) => ({
      kind: 'tournament', title: name(t, t.name), start: t.start_date, end: t.end_date, cancelled: t.status === 'cancelled', data: t,
    })),
    ...calendar.team_events.map((e) => ({
      kind: 'team_event', title: e.name, start: e.event_date, end: e.event_date, data: e,
    })),
    ...calendar.events.filter(forTeam)
      .sort((a, b) => (a.start_time || '').localeCompare(b.start_time || ''))
      .map((e) => ({ kind: e.kind, title: name(e, e.title), start: e.start_date, end: e.end_date, time: e.start_time, data: e })),
  ].map((item) => ({ ...item, key: `${item.kind}-${item.data.id}` }))
}

// The team calendar. Everyone gets it read-only as Schedule. With `editing`,
// the coach can change all of it and captains can add and edit events.
export default function SeasonCalendar({ player, seasonId, editing = false, initialMonth, onOpenEvent, onEdit, onTeam }) {
  const isCoach = player.role === 'coach'
  const { seasons, options, season, pickSeason, reload: reloadSeasons, error: seasonError } = useSeason(seasonId)
  const [team, setTeam] = useState(isCoach ? 'all' : player.team || 'all')
  const [calendar, setCalendar] = useState(null)
  const [month, setMonth] = useState(null)
  const [day, setDay] = useState(null)
  const [screen, setScreen] = useState(null) // null, or { name, ...details } for a form or tournament
  const [error, setError] = useState(null)
  const listRef = useRef(null)
  useEffect(() => { onTeam?.(team) }, [team, onTeam])

  function load() {
    return api(`/seasons/${season.id}/calendar`).then(setCalendar).catch((err) => setError(err.message))
  }

  useEffect(() => {
    if (!season) return undefined
    let active = true
    setCalendar(null)
    setError(null)
    setDay(null)
    const inSeason = (m) => m && m >= monthOf(season.start_date) && m <= monthOf(season.end_date)
    setMonth([initialMonth, monthOf(todayIso())].find(inSeason) || monthOf(season.start_date))
    api(`/seasons/${season.id}/calendar`)
      .then((c) => active && setCalendar(c))
      .catch((err) => active && setError(err.message))
    return () => { active = false }
  }, [season?.id])

  // The day's list is below the month, so bring it into view when tapped.
  useEffect(() => {
    if (day) listRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [day])

  const close = () => setScreen(null)
  const saved = () => { close(); load() }

  if (seasonError || error) return <div style={ui.page}><p style={ui.error}>{seasonError || error}</p></div>
  if (!seasons) return <div style={ui.page}><p style={ui.muted}>Loading…</p></div>

  if (screen?.name === 'season') {
    return <SeasonForm season={screen.season} onSaved={(s) => { close(); pickSeason(s.id); reloadSeasons() }} onCancel={close} />
  }
  if (!season) {
    return (
      <div style={ui.page}>
        <h2 style={ui.heading}>Calendar</h2>
        <p style={ui.muted}>No seasons are set up yet.</p>
        {editing && isCoach && <button style={ui.primaryBtn} onClick={() => setScreen({ name: 'season' })}>Add a season</button>}
      </div>
    )
  }
  const formDay = day || (month === monthOf(todayIso()) ? null : `${month}-01`)
  if (screen?.name === 'add-tournament') return <TournamentForm season={season} team={team} day={formDay} onSaved={saved} onCancel={close} />
  if (screen?.name === 'event') {
    return <EventForm season={season} event={screen.event} player={player} team={team} day={formDay} onSaved={saved} onCancel={close} />
  }
  if (screen?.name === 'tournament') {
    return <ScheduleTournament tournamentId={screen.id} season={season} isCoach={editing && isCoach} onBack={saved} />
  }

  const items = calendar && calendarItems(calendar, team)
  const from = day || `${month}-01`
  const to = day || `${month}-31`
  const listed = items?.filter((i) => i.start <= to && i.end >= from).sort((a, b) => a.start.localeCompare(b.start))

  return (
    <div style={{ ...ui.page, maxWidth: 1000 }}>
      <h2 style={ui.heading}>{editing ? `Edit ${season.name}` : `${season.name} calendar`}</h2>
      {editing && (
        <div style={styles.setup}>
          <p style={{ ...ui.muted, margin: 0 }}>
            {isCoach
              ? `The season runs ${formatDateRange(season.start_date, season.end_date)}.`
              : 'Add an event, or tap one in the list to change it. Tournaments and season dates are set by the coach.'}
          </p>
          {isCoach && (
            <div style={styles.links}>
              <button style={ui.linkBtn} onClick={() => setScreen({ name: 'season', season })}>Change dates</button>
              <button style={ui.linkBtn} onClick={() => setScreen({ name: 'season' })}>Add a season</button>
            </div>
          )}
        </div>
      )}
      <SeasonPicker seasons={options} season={season} onPick={pickSeason} />
      <Choice label="Team" options={TEAM_FILTERS} value={team} onChange={setTeam} />

      {editing && (
        <div style={{ ...ui.actions, margin: '0.25rem 0 0.75rem' }}>
          <button style={ui.primaryBtn} onClick={() => setScreen({ name: 'event' })}>Add event</button>
          {isCoach && <button style={ui.secondaryBtn} onClick={() => setScreen({ name: 'add-tournament' })}>Add tournament</button>}
        </div>
      )}

      {!items ? <p style={ui.muted}>Loading…</p> : (
        <>
          <MonthCalendar season={season} month={month} items={items} day={day} onMonth={(m) => { setMonth(m); setDay(null) }} onDay={setDay} />

          <div ref={listRef} style={styles.list}>
            <div style={styles.listHead}>
              <h3 style={{ margin: 0 }}>
                {day ? formatDay(day, { weekday: 'long', month: 'long', day: 'numeric' }) : formatDay(`${month}-01`, { month: 'long' })}
              </h3>
              {day && <button style={ui.linkBtn} onClick={() => setDay(null)}>Whole month</button>}
            </div>
            {listed.length === 0 && <p style={ui.muted}>Nothing scheduled{day ? ' this day' : ' this month'}.</p>}
            {listed.map((item) => (
              <Item
                key={item.key}
                item={item}
                showTeam={team === 'all'}
                onTournament={(t) => setScreen({ name: 'tournament', id: t.id })}
                onTeamEvent={onOpenEvent}
                onEvent={editing ? (e) => setScreen({ name: 'event', event: e }) : null}
              />
            ))}
          </div>
        </>
      )}

      {onEdit && items && <button style={{ ...ui.secondaryBtn, width: '100%', marginTop: '1rem' }} onClick={() => onEdit(month)}>Edit calendar</button>}
    </div>
  )
}

function Item({ item, showTeam, onTournament, onTeamEvent, onEvent }) {
  if (item.kind === 'tournament') return <TournamentCard tournament={item.data} showTeam={showTeam} onOpen={onTournament} />

  const card = { ...ui.card, borderLeftColor: KINDS[item.kind].fill }
  const e = item.data
  if (item.kind === 'team_event') {
    return (
      <button style={card} onClick={() => onTeamEvent(e)}>
        <div style={ui.cardName}>{e.name}</div>
        <div style={ui.cardMeta}>
          {[formatDay(e.event_date), 'Team event', FORMAT_LABELS[e.format_type], e.courses?.name].filter(Boolean).join(' · ')}
        </div>
        {e.result_summary && <div style={{ ...ui.cardMeta, ...ui.finish, whiteSpace: 'normal' }}>{e.result_summary}</div>}
      </button>
    )
  }

  const body = (
    <>
      <div style={ui.cardTop}>
        <span style={ui.cardName}>{e.title}</span>
        <span style={{ whiteSpace: 'nowrap' }}>{formatTimeRange(e.start_time, e.end_time)}</span>
      </div>
      <div style={ui.cardMeta}>
        {[formatDateRange(e.start_date, e.end_date), showTeam && TEAM_LABELS[e.team], e.location].filter(Boolean).join(' · ')}
      </div>
      {e.notes && <div style={{ ...ui.cardMeta, whiteSpace: 'pre-wrap' }}>{e.notes}</div>}
    </>
  )
  return onEvent ? <button style={card} onClick={() => onEvent(e)}>{body}</button> : <div style={card}>{body}</div>
}

const styles = {
  setup: { marginBottom: '0.75rem' },
  links: { display: 'flex', gap: '1.25rem' },
  list: { scrollMarginBottom: '5rem' },
  listHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, margin: '1rem 0 0.4rem' },
}
