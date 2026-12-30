import { useEffect, useMemo, useRef, useState } from 'react'
import * as Y from 'yjs'
import YProvider from 'y-partyserver/provider'
import { encodeAwarenessUpdate, removeAwarenessStates, type Awareness } from 'y-protocols/awareness'
import * as encoding from 'lib0/encoding'
import { ROOM_READ_ONLY, SAVED, STALE_COPY } from '@/shared/room'
import { BodyStore, genOf, noteCleared } from './bodyStore'
import { keepLeftover } from './leftover'
import { dbNames, deleteDb } from './localDb'
import { askServer, readOnlyNow, useReadOnly, useThaws } from './readOnly'

// A page body's live document: the page's room on the server (server/live/room.ts), a local copy in IndexedDB
// so typing survives a dropped connection or a closed tab, and other tabs of this browser over BroadcastChannel.

/** A room still refusing although the site is not read-only any more runs the previous deployment: asked again after this. */
const ROOM_RETRY_MS = 15_000

/** Presence: each tab renews its awareness state this often; one not renewed for the timeout is gone. */
export const PRESENCE_RENEW_MS = 15_000
const PRESENCE_TIMEOUT_MS = 35_000
/** The Yjs sync protocol's message type for awareness. */
const MESSAGE_AWARENESS = 1

export interface PageRoom {
  text: Y.Text
  awareness: Awareness
  /** Editable: synced with the room, or a local copy exists to edit offline. */
  ready: boolean
  /** The connection to the room. While offline, edits wait in the local copy. */
  status: 'connecting' | 'online' | 'offline'
  /** The body as it is now. */
  value: string
  /** This device keeps a copy. While it cannot, what is typed offline is in this tab only. */
  stored: boolean
  canWrite: boolean
}

export interface RoomUser { id: string, name: string }

// The body's local copy (offline edits, instant reopening) lives in IndexedDB, one database per user and page:
// a copy left by someone else on a shared browser must never be read, nor sent to the room under the next
// person's name. Signing out removes them all, including copies named before they carried the user.
const BODY_COPY_PREFIX = 'myo-body:'
const bodyCopyName = (userId: string, pageId: string) => `${BODY_COPY_PREFIX}${userId}:${pageId}`

// Set while the body holds edits made here that the room has not said it saved: tells losing them from merely being
// behind when the room has started over. In localStorage, which a tab closed right after typing still gets to write.
const UNSAVED_PREFIX = 'myo-body-unsaved:'
const unsavedKey = (userId: string, pageId: string) => `${UNSAVED_PREFIX}${userId}:${pageId}`

async function sha1(text: string) {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/** What `read` finds in a body's local copy; undefined when the browser does not give it. */
async function fromCopy<T>(name: string, read: (doc: Y.Doc) => T): Promise<T | undefined> {
  const doc = new Y.Doc(), copy = new BodyStore(name, doc)
  const found = await copy.ready ? read(doc) : undefined
  await copy.destroy()
  doc.destroy()
  return found
}

/** Drop the local copy of an incarnation that is over, unless another tab already has: what is there now is then the new one. */
async function dropCopy(name: string, gen: string | undefined) {
  const drop = async () => {
    const now = await fromCopy(name, doc => ({ gen: genOf(doc) }))
    if (now && now.gen === gen) await deleteDb(name)
  }
  await (navigator.locks ? navigator.locks.request(`drop:${name}`, drop) : drop())
}

/** Delete every local body copy in this browser. A database another tab still holds open is left to the browser. */
export async function clearBodyCopies() {
  noteCleared()
  for (const k of Object.keys(localStorage)) if (k.startsWith(UNSAVED_PREFIX)) localStorage.removeItem(k)
  await Promise.all((await dbNames()).filter(n => n.startsWith(BODY_COPY_PREFIX)).map(deleteDb))
}

/** Whether anything was ever typed into the page's body in this browser, in any tab, sent to the room or not. True when it cannot be known. */
export async function bodyTypedHere(userId: string, pageId: string) {
  // Deleted text leaves its items behind: typed and cleared again counts.
  return await fromCopy(bodyCopyName(userId, pageId), doc => doc.getText('main')._start !== null) ?? true
}

/** An unsent page's body as it was typed here (newPages.ts). Fails when it cannot be read: an export must not leave it out in silence. */
export async function readBody(userId: string, pageId: string) {
  const text = await fromCopy(bodyCopyName(userId, pageId), doc => doc.getText('main').toString())
  if (text === undefined) throw new Error('the local copy cannot be read')
  return text
}
export async function dropBody(userId: string, pageId: string) {
  localStorage.removeItem(unsavedKey(userId, pageId))
  await deleteDb(bodyCopyName(userId, pageId))
}

/** Each part of sending a body nobody has open waits this long. The room saves two seconds after the last change. */
const SEND_BODY_MS = 20_000
/** Brings what was typed into a new page's body to its room, while no editor does. False: try again later. */
export async function sendBody(userId: string, pageId: string): Promise<boolean> {
  const doc = new Y.Doc(), text = doc.getText('main'), local = new BodyStore(bodyCopyName(userId, pageId), doc)
  let provider: YProvider | undefined
  try {
    // Nothing read is not nothing typed.
    if (!await local.ready) return false
    const unsaved = unsavedKey(userId, pageId)
    if (text._start === null || (genOf(doc) && localStorage.getItem(unsaved) === null)) return true
    const p = provider = new YProvider(location.host, pageId, doc, { prefix: `/api/pages/${pageId}/room`, params: () => ({ gen: genOf(doc) ?? '' }), connect: false, disableBc: true })
    return await new Promise<boolean>(resolve => {
      setTimeout(() => resolve(false), SEND_BODY_MS)
      // The room says it once on connecting, maybe before this document has what others wrote.
      let saved = ''
      const check = () => void sha1(text.toString()).then(sha => { if (sha === saved) { localStorage.removeItem(unsaved); resolve(true) } })
      p.on('custom-message', (m: string) => { if (m.startsWith(SAVED)) { saved = m.slice(SAVED.length); check() } })
      p.on('sync', check)
      // Another incarnation of the body: what was typed is kept for the person by the next visit (usePageRoom).
      p.on('connection-close', (e: CloseEvent | null) => resolve(e?.code === STALE_COPY))
      void p.connect()
    })
  } finally {
    provider?.destroy()
    await local.destroy()
    doc.destroy()
  }
}

const PALETTE = ['#e06c75', '#d19a66', '#c49a2c', '#56a05b', '#3d9db3', '#4f7fd9', '#a066d3', '#cc5f9a']
export function userColor(id: string) {
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0
  return PALETTE[Math.abs(h) % PALETTE.length]
}

/**
 * `enabled: false` opens nothing (a collection whose description is hidden). `unsent`: the server does not have the page
 * yet, so nothing connects; it does, with the same document and editor, once that is over.
 */
export function usePageRoom(pageId: string, canWrite: boolean, user: RoomUser | null, enabled = true, unsent = false): PageRoom | null {
  const [room, setRoom] = useState<PageRoom | null>(null)
  // A stale local copy is dropped and the room opened again from scratch.
  const [attempt, setAttempt] = useState(0)
  // While the site is read-only no room is opened: the page shows the saved body. One open when that begins stays on
  // screen, with everything typed, but disconnected. It opens again from scratch once editing is back.
  const readOnly = !!useReadOnly(), thaws = useThaws()
  const connection = useRef<YProvider | null>(null)
  useEffect(() => { if (readOnly) connection.current?.disconnect() }, [readOnly])

  const unsentNow = useRef(unsent), start = useRef<() => void>(() => {})
  unsentNow.current = unsent
  useEffect(() => { if (!unsent) start.current() }, [unsent])

  const userId = user?.id
  useEffect(() => {
    // Of an unsent page there is no saved body to show instead, and nothing to connect to.
    const frozen = () => !!readOnlyNow() && !unsentNow.current
    if (!enabled || !userId || frozen()) return
    let disposed = false
    const doc = new Y.Doc()
    const text = doc.getText('main')
    const copy = bodyCopyName(userId, pageId), unsaved = unsavedKey(userId, pageId)
    /** The copy holds something unsaved. The mark stays until the copy is in, whatever is saved meanwhile: the copy may be of another incarnation. */
    const owing = localStorage.getItem(unsaved) !== null
    let marked = false
    let provider: YProvider | null = null
    const local = new BodyStore(copy, doc, {
      late: old => {
        const gen = genOf(doc), was = genOf(old)
        if (gen && was && gen !== was) {
          const mine = old.getText('main').toString()
          if (owing && mine !== text.toString()) keepLeftover(userId, pageId, mine)
          return false
        }
        // The room is asked again, now naming the incarnation: without that it would merge its document into another's copy.
        const p = provider
        if (was && !gen && p?.shouldConnect) {
          p.disconnect()
          setTimeout(() => { if (provider === p && !readOnlyNow()) void p.connect() })
        }
        return true
      },
      changed: () => { own ||= text._start !== null && !genOf(doc); publish() },
    })
    let synced = false
    /** Typed before there was a room: safe to go on with, as the room had nothing when the page was created. */
    let own = false
    // Offline until the first connection fails is too gloomy: a page opens as connecting.
    let status: PageRoom['status'] = 'connecting'

    const publish = () => {
      if (disposed || !provider) return
      const hasLocal = doc.getMap('meta').has('gen')
      setRoom({ text, awareness: provider.awareness, ready: synced || hasLocal || own, status: status === 'online' && !synced ? 'connecting' : status, value: text.toString(), stored: local.stored, canWrite })
    }
    const changed = (_e: unknown, tr: Y.Transaction) => {
      if (tr.local && !marked) {
        marked = true
        try { localStorage.setItem(unsaved, '1') } catch { /* full */ }
      }
      publish()
    }
    text.observe(changed)
    const saved = async (sha: string) => {
      if (owing && !local.loaded) return
      const now = text.toString()
      if (localStorage.getItem(unsaved) === null || await sha1(now) !== sha || text.toString() !== now) return
      marked = false
      localStorage.removeItem(unsaved)
    }

    // Without its copy, too: the room has the page.
    void local.ready.then(() => {
      if (disposed || frozen()) return
      own = unsentNow.current || (text._start !== null && !genOf(doc))
      // The incarnation is asked for on every connection: a tab that opened without a copy learns it only from the room.
      const p = provider = connection.current = new YProvider(location.host, pageId, doc, { prefix: `/api/pages/${pageId}/room`, params: () => ({ gen: genOf(doc) ?? '' }), connect: false, disableBc: true })
      // Tabs of different incarnations must not hear each other: they would merge two documents into a doubled body.
      const joinTabs = () => {
        const gen = genOf(doc)
        if (!gen || !p.disableBc) return
        p.bcChannel += `#${gen}`
        p.disableBc = false
        if (synced) p.connectBc()
      }
      joinTabs()
      // Tabs with the same unsent page hear each other apart from those that have the room's document.
      const channel = p.bcChannel
      if (unsentNow.current) {
        p.bcChannel = `${channel}#unsent`
        p.disableBc = false
        p.connectBc()
      }
      let started = false
      start.current = () => {
        if (started || disposed || readOnlyNow()) return
        started = true
        if (p.bcChannel === `${channel}#unsent`) {
          p.disconnectBc()
          p.disableBc = true
          p.bcChannel = channel
        }
        void p.connect()
      }
      provider.on('sync', (s: boolean) => { synced = s; if (s) joinTabs(); publish() })
      provider.on('custom-message', (m: string) => { if (m.startsWith(SAVED)) void saved(m.slice(SAVED.length)) })
      provider.on('status', ({ status: s }: { status: 'connected' | 'connecting' | 'disconnected' }) => {
        status = s === 'connected' ? 'online' : s === 'disconnected' ? 'offline' : status === 'offline' ? 'offline' : 'connecting'
        publish()
      })
      provider.on('connection-close', (e: CloseEvent | null) => {
        // A failed attempt closes too, without a 'disconnected' status: a page opened offline would stay connecting.
        status = 'offline'
        publish()
        if (disposed) return
        if (e?.code === ROOM_READ_ONLY) {
          p.disconnect()
          void askServer().then(() => setTimeout(() => { if (!disposed && !readOnlyNow()) void p.connect() }, ROOM_RETRY_MS))
          return
        }
        if (e?.code !== STALE_COPY) return
        disposed = true
        provider = connection.current = null
        p.destroy()
        const mine = text.toString(), gen = genOf(doc), kept = e.reason
        void (async () => {
          if (localStorage.getItem(unsaved) !== null && await sha1(mine) !== kept) keepLeftover(userId, pageId, mine)
          if (!owing || local.loaded) localStorage.removeItem(unsaved)
          await local.destroy()
          await dropCopy(copy, gen)
        })().finally(() => setAttempt(a => a + 1))
      })
      publish()
      if (!unsentNow.current) start.current()
    })

    // y-partyserver's provider stops the awareness timer that renews this tab's presence and drops others' that
    // went quiet. Without it a tab that vanished without saying goodbye (reload, crash, lost network) stays
    // listed forever, and the room hands that ghost to everyone who joins. The renewal is sent by hand: the
    // provider only broadcasts awareness changes, and an unchanged state is not one.
    const presence = setInterval(() => {
      const aw = provider?.awareness
      if (!aw) return
      const now = Date.now()
      if (aw.getLocalState()) {
        aw.setLocalState(aw.getLocalState())
        const enc = encoding.createEncoder()
        encoding.writeVarUint(enc, MESSAGE_AWARENESS)
        encoding.writeVarUint8Array(enc, encodeAwarenessUpdate(aw, [aw.clientID]))
        if (provider!.wsconnected && provider!.ws?.readyState === WebSocket.OPEN) provider!.ws.send(encoding.toUint8Array(enc))
      }
      const gone = [...aw.meta].filter(([id, m]) => id !== aw.clientID && now - m.lastUpdated >= PRESENCE_TIMEOUT_MS).map(([id]) => id)
      if (gone.length) removeAwarenessStates(aw, gone, 'timeout')
    }, PRESENCE_RENEW_MS)

    // Tells the room this tab is gone, so it closes the revision (see room.ts `left`), and withdraws its
    // presence at once (the provider only does so on `unload`, which browsers no longer fire reliably).
    // The provider's sendMessage writes to the socket unchecked: one still connecting (leaving a page right
    // after opening it) throws InvalidStateError inside React's cleanup and takes the app down.
    const leave = () => {
      if (!provider) return
      if (provider.ws?.readyState === WebSocket.OPEN) provider.sendMessage('leave')
      removeAwarenessStates(provider.awareness, [doc.clientID], 'leave')
    }
    window.addEventListener('pagehide', leave)

    return () => {
      disposed = true
      start.current = () => {}
      text.unobserve(changed)
      window.removeEventListener('pagehide', leave)
      clearInterval(presence)
      leave()
      provider?.destroy()
      connection.current = null
      void local.destroy()
      doc.destroy()
      setRoom(null)
    }
  }, [pageId, canWrite, attempt, enabled, userId, thaws])

  // Who this tab is, for others' cursors; the user's own other tabs and devices show as 「你*」 (see MarkdownEditor).
  useEffect(() => {
    if (!room || !user) return
    room.awareness.setLocalStateField('user', { id: user.id, name: user.name, color: userColor(user.id) })
  }, [room?.awareness, user?.id, user?.name]) // eslint-disable-line react-hooks/exhaustive-deps -- room changes on every keystroke

  return useMemo(() => room && readOnly ? { ...room, canWrite: false } : room, [room, readOnly])
}
