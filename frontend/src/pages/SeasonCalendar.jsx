import { useEffect, useState } from 'react'
import { colors } from '../theme.js'
import { api } from '../api.js'
import {
  FORMAT_LABELS, formatDateRange, formatDay, formatTimeRange, TEAM_LABELS, toDate, todayIso, toIso, useSeason,
} from '../scheduleApi.js'
import { Choice, SeasonPicker, TEAM_FILTERS, ui } from '../components/scheduleUi.jsx'
import { PracticeForm, SeasonForm, TournamentForm } from '../components/ScheduleForms.jsx'
import ScheduleTournament, { TournamentCard } from '../components/ScheduleTournament.jsx'

const KIND_COLORS = { tournament: colors.primary, team_event: colors.gold, practice: colors.textMuted }

const monthOf = (iso) => iso.slice(0, 7)

function shiftMonth(month, by) {
  const [y, m] = month.split('-').map(Number)
  return monthOf(toIso(new Date(y, m - 1 + by, 1)))
}

function lastDayOf(month) {
  const [y, m] = month.split('-').map(Number)
  return toIso(new Date(y, m, 0))
}

// Every item as { kind, start, end, data }, soonest first.
function calendarItems(calendar, team) {
  const forTeam = (row) => team === 'all' || row.team === team || row.team === 'all'
  return [
    ...calendar.tournaments.filter(forTeam).map((t) => ({ kind: 'tournament', start: t.start_date, end: t.end_date, data: t })),
    ...calendar.team_events.map((e) => ({ kind: 'team_event', start: e.event_date, end: e.event_date, data: e })),
    ...calendar.practices.filter(forTeam).map((p) => ({ kind: 'practice', start: p.practice_date, end: p.practice_date, data: p })),
  ].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))
}

export default function SeasonCalendar({ player, seasonId, onOpenEvent }) {
  const isCoach = player.role === 'coach'
  const { seasons, options, season, pickSeason, reload: reloadSeasons, error: seasonError } = useSeason(seasonId)
  const [team, setTeam] = useState(isCoach ? 'all' : player.team || 'all')
  const [calendar, setCalendar] = useState(null)
  const [month, setMonth] = useState(null)
  const [day, setDay] = useState(null)
  const [screen, setScreen] = useState(null) // null, or { name, ...details } for a form or tournament
  const [error, setError] = useState(null)

  function load() {
    return api(`/seasons/${season.id}/calendar`).then(setCalendar).catch((err) => setError(err.message))
  }

  useEffect(() => {
    if (!season) return undefined
    let active = true
    setCalendar(null)
    setError(null)
    setDay(null)
    const today = todayIso()
    const inSeason = today >= season.start_date && today <= season.end_date
    setMonth(monthOf(inSeason ? today : season.start_date))
    api(`/seasons/${season.id}/calendar`)
      .then((c) => active && setCalendar(c))
      .catch((err) => active && setError(err.message))
    return () => { active = false }
  }, [season?.id])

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
        {isCoach && <button style={ui.primaryBtn} onClick={() => setScreen({ name: 'season' })}>Add a season</button>}
      </div>
    )
  }
  if (screen?.name === 'add-tournament') return <TournamentForm season={season} team={team} day={day} onSaved={saved} onCancel={close} />
  if (screen?.name === 'practice') {
    return <PracticeForm season={season} practice={screen.practice} team={team} day={day} onSaved={saved} onCancel={close} />
  }
  if (screen?.name === 'tournament') {
    return <ScheduleTournament tournamentId={screen.id} season={season} isCoach={isCoach} onBack={saved} />
  }

  const items = calendar && calendarItems(calendar, team)
  const from = day || `${month}-01`
  const to = day || (month && lastDayOf(month))
  const listed = items?.filter((i) => i.start <= to && i.end >= from)

  return (
    <div style={ui.page}>
      <h2 style={ui.heading}>{season.name} calendar</h2>
      <SeasonPicker seasons={options} season={season} onPick={pickSeason} />
      <Choice label="Team" options={TEAM_FILTERS} value={team} onChange={setTeam} />

      {!items ? <p style={ui.muted}>Loading…</p> : (
        <>
          <MonthGrid season={season} month={month} items={items} day={day} onMonth={(m) => { setMonth(m); setDay(null) }} onDay={setDay} />

          <div style={styles.listHead}>
            <h3 style={{ margin: 0, fontSize: '1.1rem' }}>
              {day ? formatDay(day, { weekday: 'long', month: 'long', day: 'numeric' }) : formatDay(`${month}-01`, { month: 'long' })}
            </h3>
            {day && <button style={ui.linkBtn} onClick={() => setDay(null)}>Whole month</button>}
          </div>
          {listed.length === 0 && <p style={ui.muted}>Nothing scheduled{day ? ' this day' : ' this month'}.</p>}
          {listed.map((item) => (
            <Item
              key={`${item.kind}-${item.data.id}`}
              item={item}
              onTournament={(t) => setScreen({ name: 'tournament', id: t.id })}
              onEvent={onOpenEvent}
              onPractice={isCoach ? (p) => setScreen({ name: 'practice', practice: p }) : null}
            />
          ))}
        </>
      )}

      {isCoach && items && (
        <>
          <div style={ui.actions}>
            <button style={ui.primaryBtn} onClick={() => setScreen({ name: 'practice' })}>Add practice</button>
            <button style={ui.secondaryBtn} onClick={() => setScreen({ name: 'add-tournament' })}>Add tournament</button>
          </div>
          <p style={{ ...ui.muted, marginTop: '1rem' }}>
            {season.name} runs {formatDateRange(season.start_date, season.end_date)}.
          </p>
          <div style={{ display: 'flex', gap: '1.25rem' }}>
            <button style={ui.linkBtn} onClick={() => setScreen({ name: 'season', season })}>Change dates</button>
            <button style={ui.linkBtn} onClick={() => setScreen({ name: 'season' })}>Add a season</button>
          </div>
        </>
      )}
    </div>
  )
}

function MonthGrid({ season, month, items, day, onMonth, onDay }) {
  const first = toDate(`${month}-01`)
  const last = toDate(lastDayOf(month)).getDate()
  const today = todayIso()
  const days = Array.from({ length: last }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)

  return (
    <div>
      <div style={styles.monthBar}>
        <button
          style={styles.arrow} aria-label="Previous month"
          disabled={month <= monthOf(season.start_date)} onClick={() => onMonth(shiftMonth(month, -1))}
        >‹</button>
        <strong>{first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</strong>
        <button
          style={styles.arrow} aria-label="Next month"
          disabled={month >= monthOf(season.end_date)} onClick={() => onMonth(shiftMonth(month, 1))}
        >›</button>
      </div>
      <div style={styles.grid}>
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <span key={i} style={styles.dow}>{d}</span>)}
        {Array.from({ length: first.getDay() }, (_, i) => <span key={`pad-${i}`} />)}
        {days.map((iso) => {
          const kinds = [...new Set(items.filter((i) => i.start <= iso && i.end >= iso).map((i) => i.kind))]
          const selected = iso === day
          const hasTournament = kinds.includes('tournament')
          return (
            <button
              key={iso}
              aria-label={`${formatDay(iso, { month: 'long', day: 'numeric' })}${kinds.length ? `: ${kinds.map((k) => k.replace('_', ' ')).join(', ')}` : ''}`}
              aria-pressed={selected}
              onClick={() => onDay(selected ? null : iso)}
              style={{
                ...styles.day,
                ...(hasTournament ? styles.dayTournament : {}),
                ...(iso === today ? styles.dayToday : {}),
                ...(selected ? styles.daySelected : {}),
              }}
            >
              {Number(iso.slice(8))}
              <span style={styles.dots}>
                {kinds.map((k) => <span key={k} style={{ ...styles.dot, background: selected ? colors.white : KIND_COLORS[k] }} />)}
              </span>
            </button>
          )
        })}
      </div>
      <div style={styles.legend}>
        {[['tournament', 'Tournament'], ['team_event', 'Team event'], ['practice', 'Practice']].map(([kind, label]) => (
          <span key={kind} style={styles.legendItem}><span style={{ ...styles.dot, background: KIND_COLORS[kind] }} />{label}</span>
        ))}
      </div>
    </div>
  )
}

function Item({ item, onTournament, onEvent, onPractice }) {
  if (item.kind === 'tournament') return <TournamentCard tournament={item.data} onOpen={onTournament} />

  if (item.kind === 'team_event') {
    const e = item.data
    return (
      <button style={{ ...ui.card, borderLeftColor: KIND_COLORS.team_event }} onClick={() => onEvent(e)}>
        <div style={ui.cardName}>{e.name}</div>
        <div style={ui.cardMeta}>
          {[formatDay(e.event_date), 'Team event', FORMAT_LABELS[e.format_type], e.courses?.name].filter(Boolean).join(' · ')}
        </div>
        {e.result_summary && <div style={{ ...ui.cardMeta, ...ui.finish, whiteSpace: 'normal' }}>{e.result_summary}</div>}
      </button>
    )
  }

  const p = item.data
  const body = (
    <>
      <div style={ui.cardTop}>
        <span style={ui.cardName}>{p.title}</span>
        <span style={{ whiteSpace: 'nowrap' }}>{formatTimeRange(p.start_time, p.end_time)}</span>
      </div>
      <div style={ui.cardMeta}>
        {[formatDay(p.practice_date), TEAM_LABELS[p.team], p.location].filter(Boolean).join(' · ')}
      </div>
      {p.notes && <div style={{ ...ui.cardMeta, whiteSpace: 'pre-wrap' }}>{p.notes}</div>}
    </>
  )
  return onPractice
    ? <button style={ui.card} onClick={() => onPractice(p)}>{body}</button>
    : <div style={ui.card}>{body}</div>
}

const styles = {
  monthBar: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '0.25rem 0' },
  arrow: { width: 44, height: 44, border: 'none', background: 'none', color: colors.primary, fontSize: '1.7rem', lineHeight: 1 },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 3 },
  dow: { textAlign: 'center', fontSize: '0.75rem', fontWeight: 600, color: colors.textMuted, padding: '0.2rem 0' },
  day: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    minHeight: 46,
    padding: 0,
    border: '2px solid transparent',
    borderRadius: '0.6rem',
    background: 'none',
    color: colors.black,
    fontSize: '0.95rem',
  },
  dayTournament: { background: '#dbe8f3', fontWeight: 700 },
  dayToday: { borderColor: colors.primary },
  daySelected: { background: colors.primary, color: colors.white },
  dots: { display: 'flex', gap: 3, height: 6 },
  dot: { display: 'inline-block', width: 6, height: 6, borderRadius: '50%' },
  legend: { display: 'flex', gap: '1rem', flexWrap: 'wrap', margin: '0.6rem 0 0', fontSize: '0.8rem', color: colors.textMuted },
  legendItem: { display: 'inline-flex', alignItems: 'center', gap: '0.35rem' },
  listHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, margin: '1rem 0 0.4rem' },
}
