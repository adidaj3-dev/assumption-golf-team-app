import { useEffect, useState } from 'react'
import { api } from './api.js'

export const send = (method, path, body) =>
  api(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })

// Loads the seasons and tracks which one is showing. When the app's season
// switcher passes a seasonId, only seasons of that kind can be picked here,
// which is how the coach reaches next year's Fall before this year is over.
export function useSeason(seasonId) {
  const [seasons, setSeasons] = useState(null)
  const [picked, setPicked] = useState(null)
  const [error, setError] = useState(null)

  function reload() {
    return api('/seasons').then(setSeasons).catch((err) => setError(err.message))
  }
  useEffect(() => { reload() }, [])

  const given = seasons?.find((s) => s.id === seasonId)
  const options = given ? seasons.filter((s) => s.kind === given.kind) : seasons || []
  const season = options.find((s) => s.id === picked) || given || options.find((s) => s.is_current) || null
  return { seasons, options, season, pickSeason: setPicked, reload, error }
}

// Dates travel as "YYYY-MM-DD". new Date("2026-10-07") would be read as UTC
// and show as the day before in Massachusetts, so build them as local dates.
export function toDate(iso) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function toIso(date) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export const todayIso = () => toIso(new Date())

export function formatDay(iso, options = { weekday: 'short', month: 'short', day: 'numeric' }) {
  return toDate(iso).toLocaleDateString('en-US', options)
}

export function formatDateRange(start, end) {
  if (!end || start === end) return formatDay(start)
  const sameMonth = start.slice(0, 7) === end.slice(0, 7)
  const short = { month: 'short', day: 'numeric' }
  return `${formatDay(start, short)}–${sameMonth ? toDate(end).getDate() : formatDay(end, short)}`
}

export function formatTime(time) {
  if (!time) return ''
  const [h, m] = time.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

export function formatTimeRange(start, end) {
  return [start, end].filter(Boolean).map(formatTime).join(' – ')
}

export function formatToPar(n) {
  if (n == null) return '—'
  if (n === 0) return 'E'
  return n > 0 ? `+${n}` : `${n}`
}

function ordinal(n) {
  const teen = n % 100 >= 11 && n % 100 <= 13
  return `${n}${teen ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'}`
}

export function finishText(t) {
  if (!t.finish_position) return null
  return `${t.finish_tied ? 'T-' : ''}${ordinal(t.finish_position)}${t.field_size ? ` of ${t.field_size}` : ''}`
}

export const hasResult = (t) =>
  t.finish_position != null || t.team_to_par != null || t.team_strokes != null || !!t.result_notes

export const TEAM_LABELS = { men: 'Men', women: 'Women', all: 'Both teams' }

export const FORMAT_LABELS = {
  stroke_individual: 'Stroke Play — Individual',
  stroke_team: 'Stroke Play — Team',
  best_ball: 'Best Ball',
  scramble_2: '2-Man Scramble',
  scramble_4: '4-Man Scramble',
  alt_shot: 'Alternate Shot',
  shamble: 'Shamble',
  chapman: 'Chapman (Pinehurst)',
  skins: 'Skins',
  stableford: 'Stableford',
  greyhound_cup: 'Greyhound Cup',
  wolf: 'Wolf',
  match_play: 'Match Play',
}
