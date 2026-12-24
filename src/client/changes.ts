import { AGENT_COLOR, botNameOf } from '@/shared/log'
import { api } from './api'
import { onLive } from './live'
import { meNow } from './me'
import { currentWorkspace, wsApi } from './store'
import { userColor } from './room'

// Who changed a page just now, for marking what it changed on screen (spec: 2026-12-24-change-marks).

export interface Who { name: string, color: string }

/** How long after a change its result may still arrive on screen (reading the page, compiling). */
const RECENT_MS = 10_000
const recent = new Map<string, { source: string | undefined, userId: string | undefined, at: number }>()

const names = new Map<string, string>()
let namesOf: string | null = null
function loadNames() {
  const ws = currentWorkspace()
  if (!ws || namesOf === ws) return
  namesOf = ws
  // Guests may not list members: they see 「其他人」.
  api<{ userId: string, name: string }[]>(wsApi('/members')).then(list => list.forEach(m => names.set(m.userId, m.name)), () => {})
}

onLive(m => {
  if ((m.type !== 'page' && m.type !== 'code') || !m.pageId) return
  recent.set(m.pageId, { source: m.source, userId: m.userId, at: Date.now() })
  if (m.userId && m.userId !== meNow()?.id && botNameOf(m.source) === null) loadNames()
})

/** Who else changed page `id` a moment ago; null for nobody, or for this person's own edits on the web. */
export function changedBy(id: string): Who | null {
  const c = recent.get(id)
  if (!c || Date.now() - c.at > RECENT_MS) return null
  const bot = botNameOf(c.source)
  if (bot !== null) return { name: bot || '自动程序', color: AGENT_COLOR }
  if (!c.userId || c.userId === meNow()?.id) return null
  return { name: names.get(c.userId) ?? '其他人', color: userColor(c.userId) }
}

const remounts = new Set<(el: Element, who: Who) => void>()
/** An embedded component was made again because someone else changed one of the pages `ids`. */
export function componentRemounted(el: Element, ids: string[]) {
  const who = ids.map(changedBy).find(w => w)
  if (who) remounts.forEach(l => l(el, who))
}
export function onComponentRemounted(fn: (el: Element, who: Who) => void) {
  remounts.add(fn)
  return () => { remounts.delete(fn) }
}
