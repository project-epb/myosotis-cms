import type { TreeNode, ViewRow } from './api'
import { noticeServerBuild } from './build'
import { askServer, onThaw, readOnlyNow } from './readOnly'

// One WebSocket to the live hub for the whole tab. Messages say "page X changed"; listeners refetch or patch.
// Reconnects with backoff and emits a `reconnect` message so listeners can catch up on missed changes; so does the end
// of read-only mode, when the database may have been changed without a message.

export interface LiveMessage {
  /** `code`: a component's source was approved; the page itself is unchanged. */
  type: 'page' | 'tree' | 'code' | 'reconnect', pageId?: string, parentId?: string | null, revId?: string | null, shas?: Record<string, string>, source?: string
  /** Whose change it was, also when an agent made it with their token. */
  userId?: string
  /** The tree entry of a page that was saved, moved to another parent or restored; absent when the whole tree must be refetched. */
  node?: Omit<TreeNode, 'children'> & { children?: number }
  /** For a collection member that was saved, moved in or restored: its row as the collection's rows endpoint lists it. */
  row?: ViewRow
  /** What happened to the page's place, and who may see it (server/live/hub.ts). All absent from an older deployment's messages. */
  created?: true, move?: { from?: string | null, to?: string | null }, sortKey?: string, below?: number, cascaded?: true
  seen?: { memberAccess: number, isPublic: boolean, users?: string[], levels?: number[] }
}

const listeners = new Set<(m: LiveMessage) => void>()
let socket: WebSocket | null = null
let started = false

export function onLive(fn: (m: LiveMessage) => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

let recent: { m: LiveMessage, at: number }[] = []
const RECENT_MS = 60_000
/** Messages heard since then, a minute back at most. An answer to a request sent then may lack their changes. */
export const heardSince = (at: number) => recent.filter(r => r.at >= at).map(r => r.m)
/** Tells every listener. */
export function hear(m: LiveMessage) {
  const at = Date.now()
  recent = [...recent.filter(r => at - r.at < RECENT_MS), { m, at }]
  listeners.forEach(l => l(m))
}

export function startLive() {
  if (started) return
  started = true
  let delay = 1000
  let ping: ReturnType<typeof setInterval> | null = null
  let first = true
  let waiting: ReturnType<typeof setTimeout> | undefined
  onThaw(() => hear({ type: 'reconnect' }))
  const connect = () => {
    waiting = undefined
    socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live`)
    socket.onopen = () => {
      delay = 1000
      // The hub answers with its build; after a deploy this socket reconnects to the new one.
      socket?.send('hello')
      if (!first) hear({ type: 'reconnect' })
      first = false
      ping = setInterval(() => socket?.readyState === WebSocket.OPEN && socket.send('ping'), 25_000)
    }
    socket.onmessage = e => {
      if (e.data === 'pong') return
      try {
        const m = JSON.parse(e.data) as LiveMessage | { type: 'hello', build: string, readOnly?: boolean }
        if (m.type === 'hello') {
          noticeServerBuild(m.build)
          // The hub may run the previous deployment for a while: only a reason to ask.
          if (!!m.readOnly !== !!readOnlyNow()) void askServer()
        }
        else hear(m)
      } catch { /* ignore */ }
    }
    socket.onclose = () => {
      if (ping) clearInterval(ping)
      waiting = setTimeout(connect, delay)
      delay = Math.min(delay * 2, 30_000)
    }
  }
  connect()
  // Pages written offline are sent at once: without messages their old titles, read in between, would stay for the rest of the wait.
  window.addEventListener('online', () => { if (waiting) { clearTimeout(waiting); connect() } })
}
