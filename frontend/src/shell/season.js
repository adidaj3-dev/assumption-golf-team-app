import { useEffect, useMemo, useState } from 'react'
import { api } from '../api.js'

export const SEASONS = [
  { kind: 'fall', label: 'Fall' },
  { kind: 'spring', label: 'Spring' },
  { kind: 'winter', label: 'Winter / Sim' },
]

const STORAGE_KEY = 'season'

// Used until the season dates load. Winter is only a placeholder for now, so
// the app never opens on it by itself.
function seasonForDate(date) {
  return date.getMonth() >= 6 && date.getMonth() <= 10 ? 'fall' : 'spring'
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
    api('/seasons').then((r) => setRows(r || [])).catch(() => {}) // no dates yet: fall back to the calendar month
  }, [signedIn])

  return useMemo(() => {
    const current = rows.find((r) => r.is_current && r.kind !== 'winter')
    const kind = chosen || current?.kind || seasonForDate(new Date())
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
