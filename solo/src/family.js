import { useSyncExternalStore } from 'react'

// Pictures and words that belong to one family. They live with the player on
// the server, never in this public code, and are only on the phone while
// someone is signed in. Kept apart from the scores because the pictures are big.
//   { art, place: { name, town }, words, scenes: { section: { src, soft, alt, ratio, faces } } }
const KEY = 'solo-golf-family'
export const FAMILY = 'family' // the item's id
const NONE = {}
const listeners = new Set()
let family = null

export function getFamily() {
  if (!family) {
    try {
      family = JSON.parse(localStorage.getItem(KEY)) || NONE
    } catch {
      family = NONE
    }
  }
  return family
}

function set(next) {
  family = next
  try {
    if (next === NONE) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, JSON.stringify(next))
  } catch { /* shown now, but not kept if the phone is full */ }
  listeners.forEach((fn) => fn())
}

export function keepFamily(items) {
  const item = items.find((i) => i.id === FAMILY)
  if (item) set((!item.deleted && item.data) || NONE)
}
export const clearFamily = () => set(NONE)

const subscribe = (fn) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
export const useFamily = () => useSyncExternalStore(subscribe, getFamily)
