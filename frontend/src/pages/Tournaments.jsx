import { useEffect, useState } from 'react'
import { api as authedFetch } from '../api.js'
import { FORMAT_LABELS, formatDay, send, todayIso, useSeason } from '../scheduleApi.js'
import { Choice, TEAMS, ui } from '../components/scheduleUi.jsx'
import ScheduleTournament, { TournamentCard } from '../components/ScheduleTournament.jsx'
import { colors } from '../theme.js'
import { shared } from '../ui.js'

const TABS = [{ value: 'year', label: 'Tournaments' }, { value: 'events', label: 'Team events' }]

// Every real tournament of the school year with its result, plus the team
// events the coach sets up. onPlayEvent opens score entry for a team event.
export default function Tournaments({ player, seasonId, initialEventId, onPlayEvent, onTeam }) {
  const isCoach = player.role === 'coach'
  const { seasons, season, error: seasonError } = useSeason(seasonId)
  const [tab, setTab] = useState('year')
  const [team, setTeam] = useState(player.team === 'women' ? 'women' : 'men')
  const [tournaments, setTournaments] = useState(null)
  const [events, setEvents] = useState(null)
  const [courses, setCourses] = useState(null)
  const [formats, setFormats] = useState(null)
  const [open, setOpen] = useState(initialEventId ? { event: initialEventId } : null) // null, { event }, { tournament } or { create: true }
  const [error, setError] = useState(null)

  useEffect(() => { load() }, [])
  // The backdrop follows the team on screen. Team events mix both teams.
  const shownTeam = tab === 'events' || open?.event || open?.create ? 'all' : open?.tournament?.team || team
  useEffect(() => { onTeam?.(shownTeam) }, [shownTeam, onTeam])

  function load() {
    authedFetch('/schedule/tournaments').then(setTournaments).catch((err) => setError(err.message))
    authedFetch('/events').then(setEvents).catch((err) => setError(err.message))
  }

  function back() {
    setOpen(null)
    load()
  }

  function openCreate() {
    setOpen({ create: true })
    if (!formats) authedFetch('/event-formats').then(setFormats).catch((err) => setError(err.message))
    if (!courses) authedFetch('/courses').then(setCourses).catch((err) => setError(err.message))
  }

  if (open?.create) {
    return (
      <CreateEvent formats={formats} courses={courses} onCancel={back} onCreated={(ev) => { setTab('events'); setOpen({ event: ev.id }) }} />
    )
  }
  if (open?.event) return <EventDetail eventId={open.event} player={player} onPlay={onPlayEvent} onBack={back} />
  if (open?.tournament) {
    const t = open.tournament
    return (
      <ScheduleTournament
        tournamentId={t.id} season={seasons.find((s) => s.id === t.season_id)} isCoach={isCoach} onBack={back}
      />
    )
  }

  const problem = error || seasonError
  if (problem) return <div className="on-photo" style={ui.page}><p style={ui.error}>{problem}</p></div>
  if (!seasons || !tournaments || !events) return <div className="on-photo" style={ui.page}><p style={ui.muted}>Loading…</p></div>

  return (
    <div className="on-photo" style={ui.page}>
      <h2 style={ui.heading}>Tournaments</h2>
      <Choice label="Show" options={TABS} value={tab} onChange={setTab} />
      {tab === 'year' ? (
        <YearResults
          seasons={seasons.filter((s) => s.academic_year === season?.academic_year)}
          tournaments={tournaments.filter((t) => t.team === team)}
          events={events}
          team={team}
          onTeam={setTeam}
          onTournament={(t) => setOpen({ tournament: t })}
          onEvent={(ev) => setOpen({ event: ev.id })}
        />
      ) : (
        <TeamEvents events={events} isCoach={isCoach} onCreate={openCreate} onEvent={(ev) => setOpen({ event: ev.id })} />
      )}
    </div>
  )
}

function YearResults({ seasons, tournaments, events, team, onTeam, onTournament, onEvent }) {
  if (seasons.length === 0) return <p style={ui.muted}>No seasons are set up yet. The coach can add one from the calendar.</p>

  const finished = events.filter((e) => e.status === 'completed' && e.event_date)
  const inSeason = (e, s) => e.event_date >= s.start_date && e.event_date <= s.end_date

  const groups = seasons.map((s) => ({
    name: s.name,
    items: [
      ...tournaments.filter((t) => t.season_id === s.id).map((t) => ({ date: t.start_date, tournament: t })),
      ...finished.filter((e) => inSeason(e, s)).map((e) => ({ date: e.event_date, event: e })),
    ],
  }))
  // A team event played between seasons still belongs in the year's results.
  const firstYear = seasons[0].academic_year.slice(0, 4)
  const between = finished.filter((e) =>
    !seasons.some((s) => inSeason(e, s)) && e.event_date >= `${firstYear}-07-01` && e.event_date < `${Number(firstYear) + 1}-07-01`)
  if (between.length) groups.push({ name: 'Between seasons', items: between.map((e) => ({ date: e.event_date, event: e })) })

  return (
    <>
      <Choice label="Team" options={TEAMS} value={team} onChange={onTeam} />
      {groups.map((g) => (
        <section key={g.name}>
          <h3 style={ui.sectionTitle}>{g.name}</h3>
          {g.items.length === 0 && <p style={ui.muted}>No tournaments on the schedule yet.</p>}
          {g.items.sort((a, b) => a.date.localeCompare(b.date)).map(({ tournament, event }) => (tournament
            ? <TournamentCard key={tournament.id} tournament={tournament} onOpen={onTournament} />
            : <EventCard key={event.id} event={event} label="Team event" onOpen={onEvent} />))}
        </section>
      ))}
    </>
  )
}

function TeamEvents({ events, isCoach, onCreate, onEvent }) {
  const today = todayIso()
  const isPast = (e) => e.status === 'completed' || (e.event_date && e.event_date < today)
  const byDate = (a, b) => (a.event_date || '').localeCompare(b.event_date || '')
  const upcoming = events.filter((e) => !isPast(e)).sort(byDate)
  const past = events.filter(isPast).sort((a, b) => byDate(b, a))

  return (
    <>
      {isCoach && <button style={{ ...ui.primaryBtn, width: '100%' }} onClick={onCreate}>Create a team event</button>}
      {events.length === 0 && (
        <p style={ui.muted}>{isCoach ? 'Events you create show up here and on the calendar for every player.' : 'No team events yet.'}</p>
      )}
      {upcoming.length > 0 && <h3 style={ui.sectionTitle}>Coming up</h3>}
      {upcoming.map((e) => <EventCard key={e.id} event={e} onOpen={onEvent} />)}
      {past.length > 0 && <h3 style={ui.sectionTitle}>Played</h3>}
      {past.map((e) => <EventCard key={e.id} event={e} onOpen={onEvent} />)}
    </>
  )
}

function EventCard({ event: e, label, onOpen }) {
  return (
    <button style={{ ...ui.card, borderLeftColor: colors.gold }} onClick={() => onOpen(e)}>
      <div style={ui.cardName}>{e.name}</div>
      <div style={ui.cardMeta}>{eventMeta(e, label)}</div>
      {e.result_summary && <div style={{ ...ui.finish, whiteSpace: 'normal', marginTop: '0.3rem' }}>{e.result_summary}</div>}
    </button>
  )
}

function eventMeta(e, label) {
  return [label, e.event_date && formatDay(e.event_date), FORMAT_LABELS[e.format_type], `${e.num_holes} holes`, e.courses?.name]
    .filter(Boolean).join(' · ')
}

// Coach-only: post the winner, fix the wording, or reopen the event.
function EventResult({ event, onChange }) {
  const [text, setText] = useState(event.result_summary || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const posted = event.status === 'completed'

  async function run(request) {
    setBusy(true)
    setError(null)
    try {
      const updated = await request()
      setText(updated.result_summary || '')
      onChange(updated)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={styles.familyCard}>
      <label style={{ ...styles.teamName, display: 'block' }} htmlFor="event-result">Final result</label>
      <p style={styles.familyText}>
        {posted
          ? 'Posted in the tournament results. You can change the wording.'
          : 'Leave this blank to use the leaderboard winner, or type your own. Posting ends score entry.'}
      </p>
      <input
        id="event-result" style={ui.input} value={text} onChange={(e) => setText(e.target.value)}
        placeholder="e.g. Team 2 wins at -6"
      />
      <button
        style={{ ...ui.primaryBtn, width: '100%', marginTop: '0.6rem' }} disabled={busy}
        onClick={() => run(() => send('POST', `/events/${event.id}/finish`, { result_summary: text }))}
      >
        {posted ? 'Update result' : 'Post final result'}
      </button>
      {posted && (
        <button style={ui.linkBtn} disabled={busy} onClick={() => run(() => send('POST', `/events/${event.id}/reopen`))}>
          Reopen for scores
        </button>
      )}
      {error && <p style={styles.error} role="alert">{error}</p>}
    </div>
  )
}

function WolfDecisionPanel({ eventId, teams }) {
  const [holeNumber, setHoleNumber] = useState(1)
  const [saving, setSaving] = useState(null) // team id currently saving
  const [error, setError] = useState(null)
  const [picks, setPicks] = useState({}) // `${teamId}:${hole}` -> partner's id, or null for a lone wolf

  // Anyone in the group can record a pick, so show what others saved too.
  useEffect(() => {
    authedFetch(`/events/${eventId}/wolf-decisions`)
      .then((rows) => setPicks(Object.fromEntries(
        rows.map((d) => [`${d.event_team_id}:${d.hole_number}`, d.partner_player_id]),
      )))
      .catch((err) => setError(err.message))
  }, [eventId])

  async function saveDecision(team, wolfPlayerId, partnerPlayerId) {
    setSaving(team.id)
    setError(null)
    try {
      await authedFetch(`/events/${eventId}/wolf-decision`, {
        method: 'POST',
        body: {
          event_team_id: team.id,
          hole_number: Number(holeNumber),
          wolf_player_id: wolfPlayerId,
          partner_player_id: partnerPlayerId || null,
        },
      })
      setPicks((prev) => ({ ...prev, [`${team.id}:${Number(holeNumber)}`]: partnerPlayerId || null }))
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(null)
    }
  }

  return (
    <div>
      <h3 style={styles.sectionTitle}>Wolf Decisions</h3>
      <p style={styles.muted}>Wolf rotates through each group in order. Set the hole, then record who the wolf partnered with (or Lone Wolf).</p>

      <label style={styles.label}>Hole number</label>
      <input
        type="number"
        min={1}
        style={styles.input}
        value={holeNumber}
        onChange={(e) => setHoleNumber(e.target.value)}
      />

      {error && <p style={styles.error}>{error}</p>}

      {teams.map((t) => {
        if (t.members.length < 2 || !(Number(holeNumber) >= 1)) return null
        const wolfIndex = (Number(holeNumber) - 1) % t.members.length
        const wolf = t.members[wolfIndex]
        const others = t.members.filter((m) => m.player_id !== wolf.player_id)
        const pick = picks[`${t.id}:${Number(holeNumber)}`] // undefined until someone saves this hole
        const chip = (picked) => ({ ...styles.rosterChip, ...(picked ? styles.rosterChipActive : {}) })

        return (
          <div key={t.id} style={styles.wolfCard}>
            <div style={styles.teamName}>{t.team_name}</div>
            <p style={styles.muted}>Wolf on hole {holeNumber}: <strong>{wolf.full_name}</strong></p>
            <div style={styles.rosterGrid}>
              {others.map((o) => (
                <button
                  key={o.player_id}
                  style={chip(pick === o.player_id)}
                  aria-pressed={pick === o.player_id}
                  disabled={saving === t.id}
                  onClick={() => saveDecision(t, wolf.player_id, o.player_id)}
                >
                  Partner: {o.full_name}
                </button>
              ))}
              <button
                style={chip(pick === null)}
                aria-pressed={pick === null}
                disabled={saving === t.id}
                onClick={() => saveDecision(t, wolf.player_id, null)}
              >
                Lone Wolf
              </button>
            </div>
            {pick !== undefined && <p style={styles.savedNote}>Saved for hole {holeNumber} ✓</p>}
          </div>
        )
      })}
    </div>
  )
}

function FamilyLink({ eventId, slug, onChange }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const [error, setError] = useState(null)
  const url = slug ? `${window.location.origin}/t/${slug}` : null

  async function setLink(method) {
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const res = await authedFetch(`/events/${eventId}/public-link`, { method })
      onChange(res.public_slug)
    } catch {
      setError("Couldn't update the family link. Please try again.")
    } finally {
      setBusy(false)
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setMessage('Link copied ✓')
    } catch {
      setMessage('Press and hold the link above to copy it.')
    }
  }

  return (
    <div style={styles.familyCard}>
      <div style={styles.teamName}>Family link</div>
      {url ? (
        <>
          <p style={styles.familyText}>Anyone with this link can watch the live leaderboard. No login needed.</p>
          <input
            style={styles.familyUrl}
            value={url}
            readOnly
            aria-label="Family leaderboard link"
            onFocus={(e) => e.target.select()}
          />
          <button style={styles.familyBtn} onClick={copy}>Copy link</button>
          <button style={styles.familyOffBtn} onClick={() => setLink('DELETE')} disabled={busy}>
            Turn off link
          </button>
        </>
      ) : (
        <>
          <p style={styles.familyText}>
            Create a public link so families can follow along. It shows player names and scores to anyone who has it.
          </p>
          <button style={styles.familyBtn} onClick={() => setLink('POST')} disabled={busy}>
            {busy ? 'Creating…' : 'Create family link'}
          </button>
        </>
      )}
      {message && <p style={styles.savedNote}>{message}</p>}
      {error && <p style={styles.error}>{error}</p>}
    </div>
  )
}

function CreateEvent({ formats, courses, onCancel, onCreated }) {
  const [name, setName] = useState('')
  const [eventDate, setEventDate] = useState('')
  const [courseId, setCourseId] = useState('')
  const [formatType, setFormatType] = useState('')
  const [numHoles, setNumHoles] = useState(18)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()
    setError(null)
    setSaving(true)
    try {
      const ev = await authedFetch('/events', {
        method: 'POST',
        body: {
          name,
          event_date: eventDate,
          course_id: courseId || null,
          format_type: formatType,
          num_holes: Number(numHoles),
        },
      })
      onCreated(ev)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div style={styles.page}>
      <button style={styles.linkBtn} onClick={onCancel}>← Back</button>
      <h2>Create a team event</h2>
      <p style={styles.muted}>Players see it as soon as you create it. You pick the teams next.</p>

      <form onSubmit={handleSubmit}>
        <label style={styles.label}>Event name</label>
        <input style={styles.input} value={name} onChange={(e) => setName(e.target.value)} required />

        <label style={styles.label}>Date</label>
        <input type="date" style={styles.input} value={eventDate} onChange={(e) => setEventDate(e.target.value)} required />

        <label style={styles.label}>Course (optional)</label>
        <select style={styles.input} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
          <option value="">No course selected</option>
          {courses && courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>

        <label style={styles.label}>Format</label>
        <select style={styles.input} value={formatType} onChange={(e) => setFormatType(e.target.value)} required>
          <option value="" disabled>Select a format…</option>
          {formats && formats.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
        </select>

        <label style={styles.label}>Number of holes</label>
        <select style={styles.input} value={numHoles} onChange={(e) => setNumHoles(e.target.value)}>
          <option value={6}>6</option>
          <option value={9}>9</option>
          <option value={18}>18</option>
          <option value={36}>36</option>
        </select>

        {error && <p style={styles.error}>{error}</p>}

        <button style={styles.button} disabled={saving || !formatType}>
          {saving ? 'Creating…' : 'Create Event'}
        </button>
      </form>
    </div>
  )
}

function EventDetail({ eventId, player, onPlay, onBack }) {
  const isCoach = player.role === 'coach'
  const [event, setEvent] = useState(null)
  const [roster, setRoster] = useState(null)
  const [selectedPlayerIds, setSelectedPlayerIds] = useState([])
  const [groupSize, setGroupSize] = useState(2)
  const [leaderboard, setLeaderboard] = useState(null)
  const [error, setError] = useState(null)

  const PLAYABLE_FORMATS = [
    'stroke_individual', 'stroke_team', 'best_ball', 'shamble',
    'scramble_2', 'scramble_4', 'alt_shot', 'chapman',
    'stableford', 'skins', 'match_play', 'greyhound_cup', 'wolf',
  ]
  const TEAM_BALL_FORMATS = ['scramble_2', 'scramble_4', 'alt_shot', 'chapman']
  const HEAD_TO_HEAD_FORMATS = ['match_play', 'greyhound_cup']
  const BEST_BALL_STYLE_FORMATS = ['best_ball', 'shamble']

  useEffect(() => {
    load()
    if (isCoach) authedFetch('/team/players').then(setRoster).catch((err) => setError(err.message))
  }, [eventId])

  useEffect(() => {
    if (!event || !PLAYABLE_FORMATS.includes(event.format_type)) return
    loadLeaderboard()
    const interval = setInterval(loadLeaderboard, 10000)
    return () => clearInterval(interval)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event?.format_type])

  function loadLeaderboard() {
    authedFetch(`/events/${eventId}/leaderboard`).then(setLeaderboard).catch(() => {})
  }

  function load() {
    authedFetch(`/events/${eventId}`).then(setEvent).catch((err) => setError(err.message))
  }

  function togglePlayer(id) {
    setSelectedPlayerIds((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]
    )
  }

  async function generateTeams() {
    setError(null)
    try {
      await authedFetch(`/events/${eventId}/generate-teams`, {
        method: 'POST',
        body: { player_ids: selectedPlayerIds, group_size: Number(groupSize) },
      })
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  async function moveMember(memberId, fromTeamId, toTeamId) {
    if (!event) return
    const newTeams = event.teams.map((t) => {
      if (t.id === fromTeamId) return { ...t, members: t.members.filter((m) => m.player_id !== memberId) }
      if (t.id === toTeamId) {
        const moved = event.teams.find((x) => x.id === fromTeamId).members.find((m) => m.player_id === memberId)
        return { ...t, members: [...t.members, moved] }
      }
      return t
    })
    setEvent({ ...event, teams: newTeams })
    try {
      await authedFetch(`/events/${eventId}/teams`, {
        method: 'PUT',
        body: {
          teams: newTeams.map((t) => ({ team_name: t.team_name, player_ids: t.members.map((m) => m.player_id) })),
        },
      })
      load()
    } catch (err) {
      setError(err.message)
    }
  }

  async function deleteEvent() {
    if (!window.confirm(`Delete ${event.name}? Players will no longer see it.`)) return
    try {
      await send('DELETE', `/events/${eventId}`)
      onBack()
    } catch (err) {
      window.alert(err.message)
    }
  }

  if (error || !event) {
    return (
      <div style={styles.page}>
        <button style={styles.linkBtn} onClick={onBack}>← Back to Tournaments</button>
        <p style={error ? styles.error : undefined}>{error || 'Loading…'}</p>
      </div>
    )
  }

  const isOver = event.status === 'completed'
  // Players record the picks in their own group; the coach can in every group.
  const wolfGroups = event.teams.filter((t) => isCoach || t.members.some((m) => m.player_id === player.id))

  const isPlayable = PLAYABLE_FORMATS.includes(event.format_type)

  return (
    <div style={styles.page}>
      <button style={styles.linkBtn} onClick={onBack}>← Back to Tournaments</button>
      <h2>{event.name}</h2>
      <p style={styles.muted}>
        {eventMeta(event)}
      </p>

      {event.result_summary && <p style={styles.finalResult}>{event.result_summary}</p>}

      {isPlayable && !isOver && onPlay && (
        <button style={{ ...ui.primaryBtn, width: '100%', margin: '0.5rem 0 1rem' }} onClick={() => onPlay(event)}>
          Enter scores
        </button>
      )}

      {isPlayable && isCoach && (
        <FamilyLink
          eventId={eventId}
          slug={event.public_slug}
          onChange={(public_slug) => setEvent((prev) => ({ ...prev, public_slug }))}
        />
      )}

      {isPlayable && (
        <>
          <h3 style={styles.sectionTitle}>{isOver ? 'Final leaderboard' : 'Live leaderboard'}</h3>
          {!leaderboard ? (
            <p>Loading…</p>
          ) : HEAD_TO_HEAD_FORMATS.includes(event.format_type) ? (
            event.format_type === 'match_play' ? (
              <div style={styles.matchPlayCard}>
                <div style={styles.matchPlayRow}>
                  <span style={styles.matchPlaySide}>{leaderboard.team_a}</span>
                  <span style={styles.matchPlayStatus}>
                    {leaderboard.status === 0 ? 'All Square' : leaderboard.status > 0
                      ? `${leaderboard.status} UP`
                      : `${Math.abs(leaderboard.status)} UP`}
                  </span>
                  <span style={styles.matchPlaySide}>{leaderboard.team_b}</span>
                </div>
                <p style={styles.muted}>
                  {leaderboard.closed_out
                    ? `Match closed out, ${leaderboard.closed_out_margin} — ${leaderboard.status > 0 ? leaderboard.team_a : leaderboard.team_b} wins`
                    : `Thru ${leaderboard.thru} of ${leaderboard.total_holes}`}
                </p>
              </div>
            ) : (
              <div style={styles.matchPlayCard}>
                <div style={styles.matchPlayRow}>
                  <span style={styles.matchPlaySide}>{leaderboard.team_a}</span>
                  <span style={styles.matchPlayStatus}>
                    {leaderboard.cup_points_a} – {leaderboard.cup_points_b}
                  </span>
                  <span style={styles.matchPlaySide}>{leaderboard.team_b}</span>
                </div>
                <p style={styles.muted}>Thru {leaderboard.thru} of {leaderboard.total_holes} · {leaderboard.segments.length} segment{leaderboard.segments.length === 1 ? '' : 's'} decided</p>
                {leaderboard.segments.map((s, i) => (
                  <div key={i} style={styles.segmentRow}>
                    <span>Segment {i + 1} (holes {i * 6 + 1}–{i * 6 + 6})</span>
                    <span>{s.points_a} – {s.points_b}</span>
                  </div>
                ))}
                {leaderboard.cup_points_a === leaderboard.cup_points_b && leaderboard.thru === leaderboard.total_holes && (
                  <p style={styles.muted}>
                    Tiebreaker (total holes won): {leaderboard.team_a} {leaderboard.tiebreaker_holes_a} – {leaderboard.tiebreaker_holes_b} {leaderboard.team_b}
                  </p>
                )}
              </div>
            )
          ) : !leaderboard.leaderboard || leaderboard.leaderboard.length === 0 ? (
            <p style={styles.muted}>No one has started a round for this event yet.</p>
          ) : event.format_type === 'stroke_individual' ? (
            leaderboard.leaderboard.map((row, i) => (
              <div key={i} style={styles.leaderboardRow}>
                <span style={styles.leaderboardRank}>{i + 1}</span>
                <span style={styles.leaderboardName}>{row.player_name}</span>
                <span style={styles.leaderboardScore}>
                  {row.score_to_par == null ? 'Not started' : formatToPar(row.score_to_par)}
                </span>
                <span style={styles.leaderboardThru}>
                  {row.score_to_par == null ? '' : row.completed ? 'F' : `thru ${row.holes_played}`}
                </span>
              </div>
            ))
          ) : event.format_type === 'stableford' ? (
            leaderboard.leaderboard.map((row, i) => (
              <div key={i} style={styles.leaderboardRow}>
                <span style={styles.leaderboardRank}>{i + 1}</span>
                <span style={styles.leaderboardName}>{row.player_name}</span>
                <span style={styles.leaderboardScore}>
                  {row.points == null ? 'Not started' : `${row.points} pts`}
                </span>
                <span style={styles.leaderboardThru}>
                  {row.points == null ? '' : row.completed ? 'F' : `thru ${row.holes_played}`}
                </span>
              </div>
            ))
          ) : event.format_type === 'skins' ? (
            leaderboard.leaderboard.map((row, i) => (
              <div key={i} style={styles.leaderboardRow}>
                <span style={styles.leaderboardRank}>{i + 1}</span>
                <span style={styles.leaderboardName}>{row.player_name}</span>
                <span style={styles.leaderboardScore}>{row.skins} skin{row.skins === 1 ? '' : 's'}</span>
                <span style={styles.leaderboardThru}>
                  {leaderboard.carryover_pending > 0 ? `${leaderboard.carryover_pending} carrying over` : ''}
                </span>
              </div>
            ))
          ) : event.format_type === 'wolf' ? (
            leaderboard.leaderboard.map((row, i) => (
              <div key={i} style={styles.leaderboardRow}>
                <span style={styles.leaderboardRank}>{i + 1}</span>
                <span style={styles.leaderboardName}>{row.player_name}</span>
                <span style={styles.leaderboardScore}>{row.points} pts</span>
                <span style={styles.leaderboardThru}></span>
              </div>
            ))
          ) : TEAM_BALL_FORMATS.includes(event.format_type) ? (
            leaderboard.leaderboard.map((team, i) => (
              <div key={i} style={styles.teamLeaderboardCard}>
                <div style={styles.teamLeaderboardHeader}>
                  <span style={styles.leaderboardRank}>{i + 1}</span>
                  <span style={styles.leaderboardName}>{team.team_name}</span>
                  <span style={styles.leaderboardScore}>
                    {team.team_score_to_par == null ? 'Not started' : formatToPar(team.team_score_to_par)}
                  </span>
                </div>
                <div style={styles.teamMembersLine}>
                  {team.member_names.join(', ')}
                  {team.team_score_to_par != null && !team.completed && ` · thru ${team.holes_played}`}
                  {team.completed && ' · F'}
                </div>
              </div>
            ))
          ) : (
            leaderboard.leaderboard.map((team, i) => (
              <div key={i} style={styles.teamLeaderboardCard}>
                <div style={styles.teamLeaderboardHeader}>
                  <span style={styles.leaderboardRank}>{i + 1}</span>
                  <span style={styles.leaderboardName}>{team.team_name}</span>
                  <span style={styles.leaderboardScore}>
                    {team.team_score_to_par == null ? '—' : formatToPar(team.team_score_to_par)}
                  </span>
                </div>
                {team.members.map((m, j) => (
                  <div key={j} style={styles.teamMemberRow}>
                    <span>{m.player_name}</span>
                    <span>{m.score_to_par == null ? 'Not started' : formatToPar(m.score_to_par)}</span>
                  </div>
                ))}
              </div>
            ))
          )}
        </>
      )}

      {event.format_type === 'wolf' && !isOver && wolfGroups.length > 0 && (
        <WolfDecisionPanel eventId={eventId} teams={wolfGroups} />
      )}

      {isCoach && !isOver && (
        <>
          <h3 style={styles.sectionTitle}>Who's playing?</h3>
          {!roster ? (
            <p>Loading roster…</p>
          ) : (
            <div style={styles.rosterGrid}>
              {roster.map((p) => (
                <button
                  key={p.id}
                  style={{ ...styles.rosterChip, ...(selectedPlayerIds.includes(p.id) ? styles.rosterChipActive : {}) }}
                  onClick={() => togglePlayer(p.id)}
                >
                  {p.full_name}
                </button>
              ))}
            </div>
          )}

          <label style={styles.label}>Group size</label>
          <select style={styles.input} value={groupSize} onChange={(e) => setGroupSize(e.target.value)}>
            <option value={1}>1 (individuals, no teams)</option>
            <option value={2}>2</option>
            <option value={4}>4</option>
          </select>

          <button style={styles.button} onClick={generateTeams} disabled={selectedPlayerIds.length === 0}>
            🎲 Randomize Teams
          </button>
        </>
      )}

      {event.teams.length > 0 && (
        <>
          <h3 style={styles.sectionTitle}>Teams / Pairings</h3>
          {event.teams.map((t) => (
            <div key={t.id} style={styles.teamCard}>
              <div style={styles.teamName}>{t.team_name}</div>
              {t.members.map((m) => (
                <div key={m.player_id} style={styles.memberRow}>
                  <span>{m.full_name}</span>
                  {isCoach && !isOver && event.teams.length > 1 && (
                    <select
                      style={styles.moveSelect}
                      value={t.id}
                      onChange={(e) => moveMember(m.player_id, t.id, e.target.value)}
                    >
                      {event.teams.map((opt) => (
                        <option key={opt.id} value={opt.id}>{opt.team_name}</option>
                      ))}
                    </select>
                  )}
                </div>
              ))}
            </div>
          ))}
        </>
      )}

      {isCoach && (
        <>
          <EventResult event={event} onChange={(updated) => { setEvent((prev) => ({ ...prev, ...updated })); loadLeaderboard() }} />
          <button style={ui.dangerBtn} onClick={deleteEvent}>Delete event</button>
        </>
      )}
    </div>
  )
}

function formatToPar(n) {
  if (n === 0) return 'E'
  return n > 0 ? `+${n}` : `${n}`
}

const styles = {
  page: shared.page,
  sectionTitle: shared.sectionTitle,
  finalResult: { fontSize: '1.15rem', fontWeight: 700, color: colors.primary },
  leaderboardRow: {
    display: 'grid',
    gridTemplateColumns: '1.5rem 1fr auto auto',
    gap: '0.6rem',
    alignItems: 'center',
    padding: '0.6rem 0.75rem',
    background: colors.grayLight,
    borderRadius: '0.5rem',
    marginBottom: '0.4rem',
  },
  leaderboardRank: { color: '#888', fontWeight: 'bold', fontSize: '0.9rem' },
  leaderboardName: { fontWeight: 600 },
  leaderboardScore: { fontWeight: 'bold', color: colors.primary },
  leaderboardThru: { fontSize: '0.8rem', color: colors.textMuted },
  teamLeaderboardCard: {
    background: colors.grayLight,
    borderRadius: '0.6rem',
    padding: '0.75rem 1rem',
    marginBottom: '0.5rem',
  },
  teamLeaderboardHeader: { display: 'grid', gridTemplateColumns: '1.5rem 1fr auto', gap: '0.6rem', alignItems: 'center' },
  teamMembersLine: {
    fontSize: '0.85rem',
    color: colors.textMuted,
    paddingLeft: '2.1rem',
    marginTop: '0.2rem',
  },
  matchPlayCard: {
    background: colors.grayLight,
    borderRadius: '0.75rem',
    padding: '1.25rem',
    marginBottom: '1rem',
  },
  matchPlayRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  matchPlaySide: { fontWeight: 'bold', color: colors.primary, fontSize: '1.05rem' },
  matchPlayStatus: { fontWeight: 'bold', fontSize: '1.2rem' },
  segmentRow: {
    display: 'flex',
    justifyContent: 'space-between',
    fontSize: '0.85rem',
    color: colors.textMuted,
    padding: '0.3rem 0',
    borderTop: '1px solid #ddd',
  },
  wolfCard: {
    background: colors.grayLight,
    borderRadius: '0.6rem',
    padding: '1rem',
    marginTop: '0.75rem',
  },
  familyCard: {
    background: colors.grayLight,
    borderRadius: '0.6rem',
    padding: '1rem',
    marginTop: '1rem',
  },
  familyText: { fontSize: '0.85rem', color: colors.textMuted, margin: '0 0 0.75rem' },
  familyUrl: {
    width: '100%',
    boxSizing: 'border-box',
    padding: '0.6rem',
    fontSize: '1rem',
    border: `1px solid ${colors.gray}`,
    borderRadius: '0.4rem',
    marginBottom: '0.6rem',
  },
  familyBtn: {
    padding: '0.7rem 1.1rem',
    background: colors.primary,
    color: 'white',
    border: 'none',
    borderRadius: '0.5rem',
    fontSize: '1rem',
  },
  familyOffBtn: {
    marginLeft: '1rem',
    background: 'none',
    border: 'none',
    color: colors.textMuted,
    textDecoration: 'underline',
    fontSize: '0.9rem',
  },
  savedNote: { color: colors.primary, fontSize: '0.85rem', fontWeight: 600, marginTop: '0.5rem' },
  teamMemberRow: {
    display: 'flex',
    justifyContent: 'space-between',
    fontSize: '0.85rem',
    color: colors.textMuted,
    padding: '0.25rem 0 0 2.1rem',
  },
  muted: shared.muted,
  label: shared.label,
  input: shared.input,
  button: shared.primary,
  rosterGrid: { display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' },
  rosterChip: { ...shared.small, minHeight: 44 },
  rosterChipActive: {
    background: colors.primary,
    color: 'white',
    borderColor: colors.primary,
  },
  teamCard: {
    background: colors.grayLight,
    borderRadius: '0.6rem',
    padding: '1rem',
    marginBottom: '0.75rem',
  },
  teamName: { fontWeight: 'bold', color: colors.primary, marginBottom: '0.5rem' },
  memberRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '0.4rem 0',
    borderBottom: '1px solid #e0e0e0',
  },
  moveSelect: { fontSize: '0.8rem', padding: '0.2rem' },
  linkBtn: shared.back,
  error: shared.error,
}
