import { shared } from '../ui.js'
import { ui } from './scheduleUi.jsx'

// Pieces shared by the recruiting pages.

export const FIT = {
  meets: { label: 'Meets', means: 'passes your rules', color: '#1b6e2f' },
  close: { label: 'Close', means: 'just outside them', color: '#8a5a00' },
  unknown: { label: 'Missing info', means: "can't tell yet", color: '#4a5866' },
  below: { label: 'Below', means: 'not there now', color: '#b00020' },
}

export const STAGES = [
  ['new', 'New'], ['watching', 'Watching'], ['contacted', 'Contacted'], ['visit', 'Visit'],
  ['offered', 'Offered'], ['committed', 'Committed'], ['closed', 'Closed'],
].map(([value, label]) => ({ value, label }))

export const TEAM = { men: "Men's team", women: "Women's team" }

export const needsCoach = (r) => Boolean(r.draft_status || r.review_reasons.length)

export const showHandicap = (h) => (h < 0 ? `+${-h}` : String(h))

export const showDate = (iso) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export function Fit({ value }) {
  const { label, color } = FIT[value]
  return (
    <span style={{ padding: '0.15rem 0.6rem', borderRadius: '1rem', background: '#fff', color, fontSize: '0.85rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
      {label}
    </span>
  )
}

export function RecruitRow({ recruit: r, onOpen }) {
  const golf = r.scoring_average != null ? `${r.scoring_average} average` : r.handicap != null && `${showHandicap(r.handicap)} handicap`
  const facts = [r.is_sample && 'Sample', r.grad_year, r.team && TEAM[r.team], golf, r.gpa != null && `${r.gpa} GPA`]
  const note = r.draft_status === 'unsure' ? 'Check whether the last reply was sent' : r.review_reasons[0]
  return (
    <button style={shared.link} onClick={() => onOpen(r)}>
      <span style={ui.cardTop}><span style={ui.cardName}>{r.full_name}</span><Fit value={r.fit} /></span>
      <span style={{ ...ui.cardMeta, display: 'block' }}>{facts.filter(Boolean).join(' · ')}</span>
      {note && <span style={{ ...ui.cardMeta, display: 'block', fontWeight: 650 }}>{note}{r.review_reasons.length > 1 && ` (and ${r.review_reasons.length - 1} more)`}</span>}
    </button>
  )
}
