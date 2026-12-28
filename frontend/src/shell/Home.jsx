import { useEffect, useState } from 'react'
import { api } from '../api.js'
import Icon from './Icon.jsx'

function dateRange(season) {
  if (!season.startDate || !season.endDate) return null
  const fmt = (d) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  return `${fmt(season.startDate)} to ${fmt(season.endDate)}`
}

export default function Home({ player, season, go }) {
  const isCoach = player.role === 'coach'
  const [unfinished, setUnfinished] = useState(null)
  const [cardOpen, setCardOpen] = useState(false)

  // A round started and never finished is offered here. Qualifier cards
  // (marked_by set) are picked back up through Qualifier instead.
  useEffect(() => {
    api(`/players/${player.id}/rounds`)
      .then((rounds) => setUnfinished(rounds.find((r) => !r.completed && !r.marked_by) || null))
      .catch(() => {})
    if (!isCoach) {
      api('/qualifier/my-cards')
        .then((s) => setCardOpen(!!(s.active && (s.mine || s.marking))))
        .catch(() => {})
    }
  }, [player.id, isCoach])

  const qualifierNote = isCoach
    ? 'Set the groups for the next one'
    : cardOpen ? 'Your card is open. Pick it back up' : 'Play for your spot in the lineup'

  return (
    <div className="home">
      <header className="home-head">
        <h1>{season.label} season</h1>
        <p>{dateRange(season) || `Welcome back, ${player.full_name.split(' ')[0]}`}</p>
      </header>

      {unfinished && (
        <button className="resume" onClick={() => go('resume', { round: unfinished.id })}>
          <span>
            <strong>Finish your round</strong>
            <small>
              {unfinished.course_name}, {unfinished.holes_played} hole{unfinished.holes_played === 1 ? '' : 's'} entered
            </small>
          </span>
          <Icon name="arrow" />
        </button>
      )}

      <nav className="bands" aria-label="Main sections">
        <Band icon="flag" title="Individual Practice" note="Any course, any time you play" onClick={() => go('individual')} />
        <Band icon="qualifier" title="Qualifier" note={qualifierNote} live={cardOpen} onClick={() => go('qualifier')} />
        <Band icon="trophy" title="Tournament Results" note="Every event we play this year" onClick={() => go('results')} />
      </nav>
    </div>
  )
}

export function Band({ icon, title, note, live, onClick }) {
  return (
    <button className={`band${live ? ' band-live' : ''}`} onClick={onClick}>
      <span className="band-icon"><Icon name={icon} size={26} /></span>
      <span className="band-text">
        <strong>{title}</strong>
        <small>{note}</small>
      </span>
      <Icon name="arrow" />
    </button>
  )
}
