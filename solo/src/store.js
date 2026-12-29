import { useSyncExternalStore } from 'react'
import { callServer } from './api.js'
import { clearFamily, keepFamily } from './family.js'
import { courseHandicap, playingIndex, whole } from './handicap.js'
import { clearMatches, connect, loadMatches, sendAll, sendWaiting } from './matches.js'

// The phone's own copy comes first, so scoring works with no signal. Changes
// wait in `dirty` until the server has them.
const KEY = 'solo-golf-v1'
export const LISTS = ['rounds', 'courses', 'combines', 'drillLogs']
export const EMPTY = {
  code: '', role: '', player: '', name: '', trackers: {},
  handicap: null, // { source: 'ghin' | 'here', index, at } once chosen; otherwise worked out here
  index: null, // the number played off right now, saved so friends' phones can fill it in
  rounds: [], courses: [], combines: [], drillLogs: [],
  dirty: {}, // id -> kind, for everything the server does not have yet
  cursor: 0, // how far through the server's changes this phone has read
  familyRead: true,
}

let state = null
let session = { unread: 0, courseSearch: false, saveFailed: false, rejected: false, offline: false }
const listeners = new Set()
const announce = () => listeners.forEach((fn) => fn())

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY))
    // Phones from before family items read everything once more, to catch theirs.
    return { ...EMPTY, ...saved, ...(saved && !saved.familyRead && { cursor: 0, familyRead: true }) }
  } catch {
    return EMPTY
  }
}

export function getState() {
  if (!state) state = load()
  return state
}

function setSession(change) {
  session = { ...session, ...change }
  announce()
}

function commit(next) {
  state = next
  let saveFailed = false
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    saveFailed = true
  }
  setSession({ saveFailed })
}

function subscribe(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
export const useStore = () => useSyncExternalStore(subscribe, getState)
export const useSession = () => useSyncExternalStore(subscribe, () => session)

// ------------------------------------------------------------------- changes
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8)

function change(kind, id, next) {
  const now = getState()
  commit(withHandicap({ ...now, ...next, dirty: { ...now.dirty, [id]: kind } }, true))
  syncSoon()
}

// Keeps the saved handicap up to date after every round, and gives a handicap
// to rounds that were started before there was one. Just looking at a player's
// golf as the coach changes nothing; it waits for the coach to change something.
export function withHandicap(s, changing = false) {
  if (s.role !== 'player' && !changing) return s
  const index = playingIndex(s)
  if (index == null) return index === s.index ? s : { ...s, index, dirty: { ...s.dirty, settings: 'settings' } }
  const dirty = { ...s.dirty }
  const rounds = s.rounds.map((r) => {
    if (r.courseHandicap != null) return r
    dirty[r.id] = 'rounds'
    return { ...r, index, courseHandicap: whole(courseHandicap(index, r)) }
  })
  if (index !== s.index) dirty.settings = 'settings'
  return { ...s, index, rounds, dirty }
}

export function put(kind, item) {
  const list = getState()[kind]
  const known = list.some((x) => x.id === item.id)
  change(kind, item.id, { [kind]: known ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item] })
}
export const remove = (kind, id) => change(kind, id, { [kind]: getState()[kind].filter((x) => x.id !== id) })
export const saveSettings = (settings) => change('settings', 'settings', settings)

// ---------------------------------------------------------------------- sync
const settingsOf = (s) => ({ name: s.name, trackers: s.trackers, handicap: s.handicap, index: s.index })
const localItem = (s, kind, id) => (kind === 'settings' ? settingsOf(s) : s[kind].find((x) => x.id === id))

export function outgoing(s) {
  return Object.entries(s.dirty).slice(0, 200).map(([id, kind]) => {
    const data = localItem(s, kind, id)
    return data ? { id, kind, data } : { id, kind, deleted: true }
  })
}

// Folds the server's answer into the phone's copy. Anything changed here while
// the request was away stays dirty and is not overwritten.
export function merge(s, sent, answer) {
  const dirty = { ...s.dirty }
  for (const item of sent) {
    const now = localItem(s, item.kind, item.id)
    const same = item.kind === 'settings' ? JSON.stringify(now) === JSON.stringify(item.data) : now === item.data
    if (same) delete dirty[item.id]
  }
  const next = { ...s, dirty, cursor: answer.cursor }
  const incoming = answer.items.filter((i) => !(i.id in dirty))
  for (const kind of LISTS) {
    const changed = new Map(incoming.filter((i) => i.kind === kind).map((i) => [i.id, i]))
    if (changed.size) {
      next[kind] = [...s[kind].filter((x) => !changed.has(x.id)), ...[...changed.values()].filter((i) => !i.deleted).map((i) => i.data)]
    }
  }
  const settings = incoming.find((i) => i.id === 'settings' && !i.deleted)
  if (settings) Object.assign(next, { name: settings.data.name || '', trackers: settings.data.trackers || {}, handicap: settings.data.handicap || null, index: settings.data.index ?? null })
  return next
}

let running = false
let again = false
let timer = null
export function syncSoon() {
  clearTimeout(timer)
  timer = setTimeout(syncNow, 700)
}

export async function syncNow() {
  const { code, player: about } = getState()
  if (!code) return
  if (running) {
    again = true
    return
  }
  running = true
  try {
    let more = true
    while (more) {
      const sent = outgoing(getState())
      const answer = await server('sync', { items: sent, since: getState().cursor })
      if (getState().code !== code || getState().player !== about) return // signed out, or on to another player
      keepFamily(answer.items)
      commit(withHandicap(merge(getState(), sent, answer)))
      more = answer.more || Object.keys(getState().dirty).length > 0
    }
    const { unread, courseSearch, player } = await server('me')
    if (getState().code !== code || getState().player !== about) return
    if (player !== getState().player) commit({ ...getState(), player })
    sendWaiting()
    loadMatches().catch(() => {})
    setSession({ unread, courseSearch, rejected: false, offline: false })
  } catch (err) {
    setSession(err.status === 401 ? { rejected: true } : { offline: true })
  } finally {
    running = false
    if (again) {
      again = false
      syncSoon()
    }
  }
}

export const markRead = () => { if (session.unread) setSession({ unread: 0 }) }
// The coach's calls say which player they are about.
export const server = (action, body) => {
  const { code, role, player } = getState()
  return callServer(code, action, role === 'coach' && player ? { ...body, player } : body)
}
connect(server, syncSoon)

// `about` only matters for the coach's code: whose golf to open.
export async function signIn(code, about) {
  const { role, player, unread, courseSearch } = await callServer(code, 'me', { player: about })
  const before = getState()
  // The same player with a new code keeps everything, unsent changes included.
  // Rounds scored on this phone before codes existed go up with the player.
  const same = before.role === role && before.player === player
  const keep = same || (role === 'player' && !before.code) ? before : EMPTY
  const dirty = same ? before.dirty : Object.fromEntries(LISTS.flatMap((kind) => keep[kind].map((x) => [x.id, kind])))
  const answer = await callServer(code, 'sync', { since: 0, player })
  clearFamily()
  keepFamily(answer.items)
  commit(withHandicap(merge({ ...EMPTY, ...keep, code, role, player, dirty, cursor: 0 }, [], answer)))
  // A name typed here before is only needed if the server has none.
  if (!same) clearMatches()
  if (role === 'player' && getState().name && !answer.items.some((i) => i.id === 'settings')) saveSettings({})
  setSession({ unread, courseSearch, rejected: false, offline: false })
  syncNow()
}

// The coach moves between players on one phone, so this player's changes have to
// be online before the next player's golf takes their place.
export async function saveFirst() {
  for (let tries = 0; tries < 40 && Object.keys(getState().dirty).length; tries++) {
    await syncNow()
    if (session.offline || session.rejected) break
    await new Promise((done) => setTimeout(done, 250))
  }
  if (Object.keys(getState().dirty).length) throw new Error('Your last changes are still waiting for a signal. Try again in a moment.')
  await sendAll()
}

export function signOut() {
  clearMatches()
  clearFamily()
  commit(EMPTY)
  setSession({ unread: 0, rejected: false })
}

export function startSync() {
  window.addEventListener('online', syncNow)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow() })
  // Another tab changed the data: read it again, so neither overwrites the other.
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) {
      state = load()
      announce()
    }
  })
  setInterval(() => { if (!document.hidden) syncNow() }, 60000)
  syncNow()
}
