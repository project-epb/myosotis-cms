import { DurableObject } from 'cloudflare:workers'

// One hub per instance (single owner): every open admin tab holds a WebSocket here and gets a short
// message whenever any page changes, whoever changed it (editor, MCP, /api/v1). Hibernating sockets cost
// nothing while idle. Messages are hints to refetch, never the content itself.

export interface ChangeMessage {
  type: 'page' | 'tree'
  pageId?: string
  parentId?: string | null
  revId?: string | null
  /** Content hash per slot after the change; revisions coalesce, so the revId alone may not move. */
  shas?: Record<string, string>
  source?: string
  /**
   * `page` messages: the page's sidebar tree entry after the save, so clients patch their tree instead of
   * refetching all of it (a full read of the page table). Absent when other entries changed too (a visibility
   * change reaches inheriting descendants); clients then refetch.
   */
  node?: TreeNode
}

/** One entry of /api/tree. */
export interface TreeNode {
  id: string, parentId: string | null, kind: 'page' | 'collection', title: string, sortKey: string,
  visibility: string, icon: string | null, bodyLen: number, updatedAt: number
}

export class LiveHub extends DurableObject {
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
  }

  async webSocketClose(ws: WebSocket, code: number) {
    try { ws.close(code === 1005 ? 1000 : code) } catch { /* already closed */ }
  }
}
