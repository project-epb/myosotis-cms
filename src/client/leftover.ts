import { useSyncExternalStore } from 'react'

// What was typed into a body and could not be saved because the body was replaced meanwhile (room.ts). Kept in this
// browser until the person has looked at it: merging it by itself could bring back what the replacement removed.

export interface Leftover { text: string, at: number }

const PREFIX = 'myo-leftover:'
const keyOf = (userId: string, pageId: string) => `${PREFIX}${userId}:${pageId}`
const NONE: Leftover[] = []
const known = new Map<string, Leftover[]>()
const listeners = new Set<() => void>()

function read(key: string): Leftover[] {
  let list = known.get(key)
  if (!list) {
    try { list = JSON.parse(localStorage.getItem(key) ?? 'null') ?? NONE } catch { list = NONE }
    known.set(key, list!)
  }
  return list!
}
function write(key: string, list: Leftover[]) {
  known.set(key, list)
  // Too big for the browser's storage: this tab still shows it.
  try { if (list.length) localStorage.setItem(key, JSON.stringify(list)); else localStorage.removeItem(key) } catch { /* full */ }
  listeners.forEach(l => l())
}
window.addEventListener('storage', e => { if (e.key?.startsWith(PREFIX)) { known.delete(e.key); listeners.forEach(l => l()) } })

export const keepLeftover = (userId: string, pageId: string, text: string) => {
  const key = keyOf(userId, pageId), list = read(key)
  if (!list.some(l => l.text === text)) write(key, [...list, { text, at: Date.now() }])
}
export const dropLeftover = (userId: string, pageId: string, l: Leftover) => {
  const key = keyOf(userId, pageId)
  write(key, read(key).filter(x => x.at !== l.at))
}
export const useLeftovers = (userId: string, pageId: string) =>
  useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l) } }, () => read(keyOf(userId, pageId)))

/** Signing out: nobody else on this browser may read it. */
export function clearLeftovers() {
  for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX)) localStorage.removeItem(k)
  known.clear()
}
