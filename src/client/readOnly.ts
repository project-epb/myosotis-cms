import { useSyncExternalStore } from 'react'
import { BUILD_HEADER } from '@/shared/build'
import { READ_ONLY_HEADER, readOnlyFromHeader, type ReadOnly } from '@/shared/read-only'

// Whether the site is read-only for now (spec: 2026-12-27-read-only-mode). Every API answer says so, so a tab knows as
// of its last request; the live hub hints at a change (live.ts), and while read-only the tab asks again by itself.

/** How often a read-only tab asks whether editing is back. */
const ASK_MS = 30_000
/** How long the note about a refused edit stays. */
const NOTE_MS = 4000

let state: ReadOnly | null = null
/** Counts the times editing came back: what was opened read-only opens again. */
let thaws = 0
let noted = false
let asking: ReturnType<typeof setInterval> | undefined
let noteTimer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()
const thawed = new Set<() => void>()
const emit = () => listeners.forEach(l => l())
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

export const readOnlyNow = () => state
export const useReadOnly = () => useSyncExternalStore(subscribe, readOnlyNow)
export const useThaws = () => useSyncExternalStore(subscribe, () => thaws)
/** Runs `fn` whenever editing comes back. */
export const onThaw = (fn: () => void) => { thawed.add(fn) }

export function noticeReadOnly(res: Response) {
  // An answer without the build is not the Worker's own (a proxy's error page) and says nothing either way.
  if (!res.headers.has(BUILD_HEADER)) return
  const next = readOnlyFromHeader(res.headers.get(READ_ONLY_HEADER))
  if (next?.reason === state?.reason) return
  const thaw = !!state && !next
  state = next
  clearInterval(asking)
  if (next) asking = setInterval(() => void askServer(), ASK_MS)
  if (thaw) { thaws++; noted = false }
  emit()
  if (thaw) thawed.forEach(fn => fn())
}

/** Hear it from the server, for when something else hints that it changed. */
export const askServer = () => fetch('/api/instance', { cache: 'no-store' }).then(noticeReadOnly).catch(() => {})

/** An edit was refused: say why for a moment. */
export function noteRefused() {
  noted = true
  clearTimeout(noteTimer)
  noteTimer = setTimeout(() => { noted = false; emit() }, NOTE_MS)
  emit()
}
export const useRefusedNote = () => useSyncExternalStore(subscribe, () => noted)

/** For edits that show before the server has them: true (and a note) when there is no point in starting. */
export function refuseEdit() {
  if (!state) return false
  noteRefused()
  return true
}
