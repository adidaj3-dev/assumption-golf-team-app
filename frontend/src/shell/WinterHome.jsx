import { useEffect, useState } from 'react'
import { api } from '../api.js'
import { clock } from '../bay.js'
import { formatDay, todayIso } from '../scheduleApi.js'
import { Band } from './Home.jsx'

export default function WinterHome({ player, go }) {
  const [now, setNow] = useState(null)
  useEffect(() => { api('/sim/home').then(setNow).catch(() => {}) }, []) // the sections still open without it

  return (
    <div className="home">
      <header className="home-head">
        <h1>Off Season Training</h1>
        <p>{now ? (now.in_use_now ? 'The bay is in use right now' : 'The bay is open right now') : `Welcome back, ${player.full_name.split(' ')[0]}`}</p>
      </header>
      <nav className="bands" aria-label="Main sections">
        <Band icon="calendar" title="Bay Schedule" note={bayNote(now)} onClick={() => go('bay')} />
        <Band
          icon="trophy" title="Weekly Tournament" note={tournamentNote(now?.tournament, player)}
          live={!!now?.tournament} onClick={() => go('sim-tournament', now?.tournament ? { tournament: now.tournament.id } : {})}
        />
        <Band icon="target" title="Weekly Skills Tests" note={combineNote(now?.combines)} onClick={() => go('sim-combines')} />
        <Band icon="flag" title="Find a Course" note="Search any course and see every tee" onClick={() => go('courses')} />
      </nav>
    </div>
  )
}

function bayNote(now) {
  if (now?.my_next) {
    const { start } = now.my_next
    const day = start.slice(0, 10)
    return `You're on ${day <= todayIso() ? 'today' : formatDay(day)} at ${clock(start)}`
  }
  if (now?.open_through) return `Booking is open through ${formatDay(now.open_through)}`
  return 'See who has the bay'
}

function tournamentNote(t, player) {
  if (!t) return 'Leaderboards for the men and women'
  if (player.role === 'coach') return `${t.name} at ${t.course_name}`
  return t.posted >= t.num_rounds ? `${t.name}: your score is in` : `${t.name}: post by ${formatDay(t.end_date)}`
}

function combineNote(c) {
  if (!c?.assigned) return 'What each team is working on'
  return c.done >= c.assigned ? "This week's are all done" : `${c.done} of ${c.assigned} done this week`
}
