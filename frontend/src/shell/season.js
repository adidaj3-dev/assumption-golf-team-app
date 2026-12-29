import { useEffect, useMemo, useState } from 'react'
import { api } from '../api.js'

export const SEASONS = [
  { kind: 'fall', label: 'Fall' },
  { kind: 'spring', label: 'Spring' },
  { kind: 'winter', label: 'Off Season Training', short: 'Off Season' },
]

const STORAGE_KEY = 'season'

// Used until the season dates load, or if a season has none.
const USUAL = { fall: ['09-01', '10-31'], spring: ['03-01', '05-31'] }

// The season the app opens on: fall or spring between their first and last
// days, off season training the rest of the year. A year with no dates yet
// uses the same days as the latest year that has them.
export function seasonForDate(rows, today = new Date().toLocaleDateString('en-CA')) {
  const inSeason = (kind) => {
    const dated = rows.filter((r) => r.kind === kind).sort((a, b) => b.start_date.localeCompare(a.start_date))
    const year = today.slice(0, 4)
    const row = dated.find((r) => r.start_date.slice(0, 4) === year)
    if (row) return row.start_date <= today && today <= row.end_date
    const [first, last] = dated[0] ? [dated[0].start_date.slice(5), dated[0].end_date.slice(5)] : USUAL[kind]
    return first <= today.slice(5) && today.slice(5) <= last
  }
  return ['fall', 'spring'].find(inSeason) || 'winter'
}

function savedChoice() {
  const saved = sessionStorage.getItem(STORAGE_KEY)
  return SEASONS.some((s) => s.kind === saved) ? saved : null
}

// Which season the app is showing. A choice lasts until the app is closed, so
// it opens on the current season each time.
export function useSeasonState(signedIn) {
  const [chosen, setChosen] = useState(savedChoice)
  const [rows, setRows] = useState([])

  useEffect(() => {
    if (!signedIn) return
    api('/seasons').then((r) => setRows(r || [])).catch(() => {}) // no dates yet: fall back to the usual ones
  }, [signedIn])

  return useMemo(() => {
    const current = rows.find((r) => r.is_current)
    const kind = chosen || seasonForDate(rows)
    const ofKind = rows
      .filter((r) => r.kind === kind)
      .sort((a, b) => String(b.start_date).localeCompare(String(a.start_date)))
    const row = ofKind.find((r) => r.is_current)
      || ofKind.find((r) => r.academic_year === current?.academic_year)
      || ofKind[0]
    return {
      kind,
      label: SEASONS.find((s) => s.kind === kind).label,
      id: row?.id,
      startDate: row?.start_date,
      endDate: row?.end_date,
      choose(next) {
        sessionStorage.setItem(STORAGE_KEY, next)
        setChosen(next)
      },
    }
  }, [rows, chosen])
}
