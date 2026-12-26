import { useEffect, useState } from 'react'
import * as Y from 'yjs'
import YProvider from 'y-partyserver/provider'
import { IndexeddbPersistence } from 'y-indexeddb'
import { encodeAwarenessUpdate, removeAwarenessStates, type Awareness } from 'y-protocols/awareness'
import * as encoding from 'lib0/encoding'

// A page body's live document: the page's room on the server (server/live/room.ts), a local copy in IndexedDB
// so typing survives a dropped connection or a closed tab, and other tabs of this browser over BroadcastChannel.

/** The room closes with this when the local copy belongs to an older incarnation of it (see room.ts). */
const STALE_COPY = 4409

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
  canWrite: boolean
}

export interface RoomUser { id: string, name: string }

// The body's local copy (offline edits, instant reopening) lives in IndexedDB, one database per user and page:
// a copy left by someone else on a shared browser must never be read, nor sent to the room under the next
// person's name. Signing out removes them all, including copies named before they carried the user.
const BODY_COPY_PREFIX = 'myo-body:'
const bodyCopyName = (userId: string, pageId: string) => `${BODY_COPY_PREFIX}${userId}:${pageId}`

/** Delete every local body copy in this browser. A database another tab still holds open is left to the browser. */
export async function clearBodyCopies() {
  const dbs = await indexedDB.databases?.() ?? []
  await Promise.all(dbs.filter(d => d.name?.startsWith(BODY_COPY_PREFIX)).map(d => new Promise<void>(resolve => {
    const req = indexedDB.deleteDatabase(d.name!)
    req.onsuccess = req.onerror = req.onblocked = () => resolve()
  })))
}

/** Whether anything was ever typed into the page's body in this browser, in any tab, sent to the room or not. */
export async function bodyTypedHere(userId: string, pageId: string) {
  const doc = new Y.Doc()
  const local = new IndexeddbPersistence(bodyCopyName(userId, pageId), doc)
  await local.whenSynced
  // Deleted text leaves its items behind: typed and cleared again counts.
  const typed = doc.getText('main')._start !== null
  await local.destroy()
  doc.destroy()
  return typed
}

const PALETTE = ['#e06c75', '#d19a66', '#c49a2c', '#56a05b', '#3d9db3', '#4f7fd9', '#a066d3', '#cc5f9a']
export function userColor(id: string) {
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0
  return PALETTE[Math.abs(h) % PALETTE.length]
}

/** `enabled: false` opens nothing (a collection whose description is hidden). */
export function usePageRoom(pageId: string, canWrite: boolean, user: RoomUser | null, enabled = true): PageRoom | null {
  const [room, setRoom] = useState<PageRoom | null>(null)
  // A stale local copy is dropped and the room opened again from scratch.
  const [attempt, setAttempt] = useState(0)

  const userId = user?.id
  useEffect(() => {
    if (!enabled || !userId) return
    let disposed = false
    const doc = new Y.Doc()
    const text = doc.getText('main')
    const local = new IndexeddbPersistence(bodyCopyName(userId, pageId), doc)
    let provider: YProvider | null = null
    let synced = false
    // Offline until the first connection fails is too gloomy: a page opens as connecting.
    let status: PageRoom['status'] = 'connecting'

    const publish = () => {
      if (disposed || !provider) return
      const hasLocal = doc.getMap('meta').has('gen')
      setRoom({ text, awareness: provider.awareness, ready: synced || hasLocal, status: status === 'online' && !synced ? 'connecting' : status, value: text.toString(), canWrite })
    }
    text.observe(publish)

    void local.whenSynced.then(() => {
      if (disposed) return
      const gen = doc.getMap('meta').get('gen') as string | undefined
      provider = new YProvider(location.host, pageId, doc, { prefix: `/api/pages/${pageId}/room`, params: { gen: gen ?? '' } })
      provider.on('sync', (s: boolean) => { synced = s; publish() })
      provider.on('status', ({ status: s }: { status: 'connected' | 'connecting' | 'disconnected' }) => {
        status = s === 'connected' ? 'online' : s === 'disconnected' ? 'offline' : status === 'offline' ? 'offline' : 'connecting'
        publish()
      })
      provider.on('connection-close', (e: CloseEvent | null) => {
        // A failed attempt closes too, without a 'disconnected' status: a page opened offline would stay connecting.
        status = 'offline'
        publish()
        if (e?.code !== STALE_COPY || disposed) return
        disposed = true
        provider?.destroy()
        provider = null
        void local.clearData().then(() => setAttempt(a => a + 1))
      })
      publish()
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
      text.unobserve(publish)
      window.removeEventListener('pagehide', leave)
      clearInterval(presence)
      leave()
      provider?.destroy()
      void local.destroy()
      doc.destroy()
      setRoom(null)
    }
  }, [pageId, canWrite, attempt, enabled, userId])

  // Who this tab is, for others' cursors; the user's own other tabs and devices show as 「你*」 (see MarkdownEditor).
  useEffect(() => {
    if (!room || !user) return
    room.awareness.setLocalStateField('user', { id: user.id, name: user.name, color: userColor(user.id) })
  }, [room?.awareness, user?.id, user?.name]) // eslint-disable-line react-hooks/exhaustive-deps -- room changes on every keystroke

  return room
}
