import { useSyncExternalStore } from 'react'

// Live matches are shared, so the server has the real copy. This phone keeps
// the last one it saw, plus any scores still waiting for a signal.
const KEY = 'solo-golf-matches-v1'
const EMPTY = { list: null, friends: [], open: {}, pending: {} }
const KEEP = 10 // matches kept on the phone

let state = null
const listeners = new Set()
function get() {
  if (!state) {
    try { state = { ...EMPTY, ...JSON.parse(localStorage.getItem(KEY)) } } catch { state = EMPTY }
  }
  return state
}
function set(change) {
  state = { ...get(), ...change }
  try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* it is still on screen, and still sent */ }
  listeners.forEach((fn) => fn())
}
const subscribe = (fn) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
export const useMatches = () => useSyncExternalStore(subscribe, get)
export const clearMatches = () => { if (globalThis.localStorage) set(EMPTY) }

// Holes entered here cover whatever the server last said until it has them.
export function overlay(scores, pending = {}) {
  const next = { ...scores }
  for (const [at, data] of Object.entries(pending)) {
    const [slot, hole] = at.split(':')
    next[slot] = { ...next[slot], [hole]: data }
  }
  return next
}

// Set by the store, so this file does not need the sign-in or the round list.
let server = null
let onFinal = null
export function connect(ask, finished) {
  server = ask
  onFinal = finished
}

function receive({ match, scores }, sent = {}) {
  const { open, pending, list } = get()
  const waiting = Object.fromEntries(Object.entries(pending[match.id] || {}).filter(([at, data]) => sent[at] !== data))
  const was = open[match.id]?.match.status
  const recent = Object.entries(open).filter(([id]) => id !== match.id).slice(1 - KEEP)
  set({
    open: { ...Object.fromEntries(recent), [match.id]: { match, scores } },
    pending: { ...pending, [match.id]: match.status === 'live' ? waiting : {} },
    list: [match, ...(list || []).filter((m) => m.id !== match.id)].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  })
  if (match.status === 'final' && was !== 'final') onFinal()
}

export const loadMatches = async () => {
  const was = get().list
  const { matches, friends } = await server('matches.list')
  set({ list: matches, friends })
  // Someone else ended one of these, so there may be a new round to fetch.
  if (was && matches.some((m) => m.status === 'final' && was.some((w) => w.id === m.id && w.status === 'live'))) onFinal()
}

export const createMatch = async (match) => receive(await server('matches.create', match))
export const finishMatch = async (id, result) => { await sendScores(id); receive(await server('matches.finish', { id, result })) }
export const reopenMatch = async (id) => receive(await server('matches.reopen', { id }))
export async function deleteMatch(id) {
  await server('matches.delete', { id })
  forget(id)
}
export function forget(id) {
  const { list, open, pending } = get()
  const without = (o) => Object.fromEntries(Object.entries(o).filter(([key]) => key !== id))
  set({ list: (list || []).filter((m) => m.id !== id), open: without(open), pending: without(pending) })
}

const sending = new Map()
const timers = {}
export function saveScore(id, slot, hole, data) {
  const { pending } = get()
  set({ pending: { ...pending, [id]: { ...pending[id], [`${slot}:${hole}`]: data } } })
  clearTimeout(timers[id])
  timers[id] = setTimeout(() => sendScores(id).catch(() => {}), 600)
}

// Sends what is waiting and reads the match back, one request at a time.
export async function sendScores(id) {
  await sending.get(id)?.catch(() => {})
  const sent = { ...get().pending[id] }
  const changes = Object.entries(sent).map(([at, data]) => ({ slot: at.split(':')[0], hole: Number(at.split(':')[1]), data }))
  const work = server(changes.length ? 'matches.score' : 'matches.get', { id, changes }).then((answer) => receive(answer, sent))
  sending.set(id, work)
  return work
}

const unsent = () => Object.entries(get().pending).filter(([, holes]) => Object.keys(holes).length).map(([id]) => id)
export const sendWaiting = () => { for (const id of unsent()) sendScores(id).catch(() => {}) }
export const sendAll = () => Promise.all(unsent().map(sendScores))
