import { useEffect, useState } from 'react'
import * as Y from 'yjs'
import YProvider from 'y-partyserver/provider'
import { IndexeddbPersistence } from 'y-indexeddb'
import type { Awareness } from 'y-protocols/awareness'

// A page body's live document: the page's room on the server (server/live/room.ts), a local copy in IndexedDB
// so typing survives a dropped connection or a closed tab, and other tabs of this browser over BroadcastChannel.

/** The room closes with this when the local copy belongs to an older incarnation of it (see room.ts). */
const STALE_COPY = 4409

export interface PageRoom {
  text: Y.Text
  awareness: Awareness
  /** Editable: synced with the room, or a local copy exists to edit offline. */
  ready: boolean
  /** The body as it is now. */
  value: string
  canWrite: boolean
}

export interface RoomUser { id: string, name: string }

const PALETTE = ['#e06c75', '#d19a66', '#c49a2c', '#56a05b', '#3d9db3', '#4f7fd9', '#a066d3', '#cc5f9a']
export function userColor(id: string) {
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0
  return PALETTE[Math.abs(h) % PALETTE.length]
}

export function usePageRoom(pageId: string, canWrite: boolean, user: RoomUser | null): PageRoom | null {
  const [room, setRoom] = useState<PageRoom | null>(null)
  // A stale local copy is dropped and the room opened again from scratch.
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let disposed = false
    const doc = new Y.Doc()
    const text = doc.getText('main')
    const local = new IndexeddbPersistence(`myo-body:${pageId}`, doc)
    let provider: YProvider | null = null
    let synced = false

    const publish = () => {
      if (disposed || !provider) return
      const hasLocal = doc.getMap('meta').has('gen')
      setRoom({ text, awareness: provider.awareness, ready: synced || hasLocal, value: text.toString(), canWrite })
    }
    text.observe(publish)

    void local.whenSynced.then(() => {
      if (disposed) return
      const gen = doc.getMap('meta').get('gen') as string | undefined
      provider = new YProvider(location.host, pageId, doc, { prefix: `/api/pages/${pageId}/room`, params: { gen: gen ?? '' } })
      provider.on('sync', (s: boolean) => { synced = s; publish() })
      provider.on('connection-close', (e: CloseEvent | null) => {
        if (e?.code !== STALE_COPY || disposed) return
        disposed = true
        provider?.destroy()
        provider = null
        void local.clearData().then(() => setAttempt(a => a + 1))
      })
      publish()
    })

    // Tells the room this tab is gone, so it closes the revision (see room.ts `left`).
    const leave = () => provider?.sendMessage('leave')
    window.addEventListener('pagehide', leave)

    return () => {
      disposed = true
      text.unobserve(publish)
      window.removeEventListener('pagehide', leave)
      leave()
      provider?.destroy()
      void local.destroy()
      doc.destroy()
      setRoom(null)
    }
  }, [pageId, canWrite, attempt])

  // Who this tab is, for others' cursors; the user's own other tabs and devices show as 「你*」 (see MarkdownEditor).
  useEffect(() => {
    if (!room || !user) return
    room.awareness.setLocalStateField('user', { id: user.id, name: user.name, color: userColor(user.id) })
  }, [room?.awareness, user?.id, user?.name]) // eslint-disable-line react-hooks/exhaustive-deps -- room changes on every keystroke

  return room
}
