import { DurableObject } from 'cloudflare:workers'
import type { Row } from '@/shared/view'
import { BUILD } from '@/shared/build'
import { readOnlyOf, type ReadOnlyEnv } from '../core/read-only'

// One hub per instance: every open admin tab holds a WebSocket here and gets a short message whenever any
// page changes, whoever changed it (editor, MCP, /api/v1). Hibernating sockets cost nothing while idle.
// Messages are hints to refetch, never the content itself. They are not filtered by access: tree entries
// carry titles, so this must change before a second person can sign in (spec: 2026-12-01-workspaces, Out).

export interface ChangeMessage {
  /** `code`: a component's source was approved, so another one may run now; the page itself is unchanged. */
  type: 'page' | 'tree' | 'code'
  pageId?: string
  parentId?: string | null
  revId?: string | null
  /** Content hash per slot after the change; revisions coalesce, so the revId alone may not move. */
  shas?: Record<string, string>
  source?: string
  /** Whose change it was. */
  userId?: string
  /**
   * `page` messages: the page's sidebar tree entry after the save, so clients patch their tree instead of
   * refetching all of it (a full read of the page table). Absent when other entries changed too (an access
   * change reaches inheriting descendants); clients then refetch. It has no `access`: that depends on the viewer.
   * `tree` messages: the entry of a page that came to another parent or back from the trash, with its `children`.
   */
  node?: TreeNode & { /** Live children, up to CHILDREN_CAP. */ children?: number }
  /** For a collection member that was saved, moved in or restored: its row as the collection's rows endpoint lists it. */
  row?: Row
  /** `page` messages: this is the page's first save, so no list read before it has the page. */
  created?: true
  /**
   * `tree` messages: the parents whose live children changed, null being the top level. `from` is absent for a page
   * that comes back from the trash, `to` for one that goes there, both when only trashed pages were removed. The same
   * parent twice: only the order changed. A message without `move` comes from an older deployment and may mean anything.
   */
  move?: { from?: string | null, to?: string | null }
  /** `tree` messages of a move: the page's new place among its siblings. */
  sortKey?: string
  /** `tree` messages of a page that left its parent or came to one: how many pages below went along. */
  below?: number
  /** `tree` messages of a move: what the pages below inherit changed too, so their entries are out of date. */
  cascaded?: true
  /** With `row`, for a page that is new, came or left, and when an access change came with `node`: who may see the page. */
  seen?: SeenBy
}

/**
 * Who may see a page, by the rules of core/access.ts. The hub sends every message to everybody, so a client that puts
 * a pushed page into a list has to leave out what a read would not have given its reader (client/liveRows.ts, client/store.ts).
 */
export interface SeenBy {
  memberAccess: number
  isPublic: boolean
  /** People whose personal access includes it; absent when not looked up. */
  users?: string[]
  /** The level of each of `users`, in the same order. */
  levels?: number[]
}

/** One entry of the workspace tree, without the viewer's own level. */
export interface TreeNode {
  id: string, parentId: string | null, workspaceId: string, kind: 'page' | 'collection', title: string, sortKey: string,
  memberAccess: number, isPublic: boolean, icon: string | null, bodyLen: number, contentModel: 'markdown' | 'tsx' | 'css' | 'canvas' | 'slides', updatedAt: number
}

/** What a socket was last told of the deployment. */
interface Told { build: string, readOnly: boolean }

export class LiveHub extends DurableObject<ReadOnlyEnv> {
  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('upgrade') === 'websocket') {
      const pair = new WebSocketPair()
      this.ctx.acceptWebSocket(pair[1])
      return new Response(null, { status: 101, webSocket: pair[0] })
    }
    if (req.method === 'POST') {
      const body = await req.text()
      for (const ws of this.ctx.getWebSockets()) {
        try { ws.send(body) } catch { /* closing socket */ }
      }
      return new Response('ok')
    }
    return new Response('Not found', { status: 404 })
  }

  async webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer) {
    // Clients ping to keep proxies from dropping idle connections.
    if (msg === 'ping') ws.send('pong')
    // Tells each socket the build once, so a page built before the last deploy offers a reload (client/build.ts), and
    // whether the deployment is read-only.
    // Asked on connect, and checked on every ping: a deploy does not close open sockets, but the next ping wakes
    // this object running the new code. Once per socket per deployment, because clients from before `hello` existed
    // take any unknown message as a reason to refetch the tree.
    const now: Told = { build: BUILD, readOnly: !!readOnlyOf(this.env) }
    const told = ws.deserializeAttachment() as Told | null
    if (msg === 'hello' || (msg === 'ping' && (told?.build !== now.build || !!told.readOnly !== now.readOnly))) {
      ws.send(JSON.stringify({ type: 'hello', ...now }))
      ws.serializeAttachment(now)
    }
  }

  async webSocketClose(ws: WebSocket, code: number) {
    try { ws.close(code === 1005 ? 1000 : code) } catch { /* already closed */ }
  }
}
