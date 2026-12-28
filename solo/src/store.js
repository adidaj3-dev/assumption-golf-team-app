import { useSyncExternalStore } from 'react'

// Everything is kept on this device. There is no account and no server.
const KEY = 'solo-golf-v1'
const EMPTY = { name: '', courses: [], rounds: [], combines: [], drillLogs: [], backedUpAt: null }

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const wholeOrNull = (v) => v == null || Number.isInteger(v)
const validHoles = (holes) =>
  Array.isArray(holes) && holes.length > 0 && holes.every((h) => isObject(h) && [3, 4, 5, 6].includes(h.par) && wholeOrNull(h.yards))
const validDate = (d) => typeof d === 'string' && !Number.isNaN(Date.parse(d))

const CHECKS = {
  courses: (c) => typeof c.name === 'string' && validHoles(c.holes),
  rounds: (r) =>
    typeof r.courseName === 'string' && validDate(r.startedAt) && (r.completedAt == null || validDate(r.completedAt)) &&
    validHoles(r.holes) && Array.isArray(r.scores) && r.scores.length === r.holes.length &&
    r.scores.every((s) => s === null || (isObject(s) && Number.isInteger(s.strokes) && s.strokes > 0 && wholeOrNull(s.putts))),
  combines: (c) => typeof c.slug === 'string' && Number.isFinite(c.points) && validDate(c.at),
  drillLogs: (l) => typeof l.drillId === 'string' && Number.isFinite(l.value) && validDate(l.at),
}

// Reads a backup file. Throws rather than let a wrong or damaged file replace
// good data.
export function parseBackup(text) {
  let raw
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('That file is not a backup from this app.')
  }
  if (!isObject(raw) || raw.app !== KEY || !isObject(raw.data)) throw new Error('That file is not a backup from this app.')
  const { data } = raw
  for (const [list, check] of Object.entries(CHECKS)) {
    if (!Array.isArray(data[list]) || !data[list].every((x) => isObject(x) && typeof x.id === 'string' && check(x))) {
      throw new Error('That backup is damaged, so nothing was changed.')
    }
  }
  return { ...EMPTY, ...data, name: String(data.name || '') }
}

export const makeBackup = (data) => JSON.stringify({ app: KEY, savedAt: new Date().toISOString(), data })

function load() {
  try {
    return { ...EMPTY, ...JSON.parse(localStorage.getItem(KEY)) }
  } catch {
    return EMPTY
  }
}

let state = null
let saveFailed = false
const listeners = new Set()
const announce = () => listeners.forEach((fn) => fn())

export function getState() {
  if (!state) state = load()
  return state
}

export function update(change) {
  state = { ...getState(), ...change(getState()) }
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
    saveFailed = false
  } catch {
    saveFailed = true
  }
  announce()
}

function subscribe(fn) {
  listeners.add(fn)
  // A second tab changed the data: read it again, so neither overwrites the other.
  const onStorage = (e) => {
    if (e.key === KEY) {
      state = load()
      fn()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(fn)
    window.removeEventListener('storage', onStorage)
  }
}

export const useStore = () => useSyncExternalStore(subscribe, getState)
export const useSaveFailed = () => useSyncExternalStore(subscribe, () => saveFailed)

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
export const put = (list, item) =>
  update((s) => ({ [list]: s[list].some((x) => x.id === item.id) ? s[list].map((x) => (x.id === item.id ? item : x)) : [...s[list], item] }))
export const remove = (list, id) => update((s) => ({ [list]: s[list].filter((x) => x.id !== id) }))
