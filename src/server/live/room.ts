import * as Y from 'yjs'
import { YServer } from 'y-partyserver'
import type { Connection, ConnectionContext, WSMessage } from 'partyserver'
import * as awarenessProtocol from 'y-protocols/awareness'
import * as encoding from 'lib0/encoding'
import { and, eq } from 'drizzle-orm'
import { ulid } from 'ulid'
import { getDb, type DB } from '../db'
import * as t from '../db/schema'
import { HttpError, keepAside, loadPage, savePage, sha1, type SaveResult } from '../core/pages'
import { ReadOnlyError, WriteGuard, guardD1, type ReadOnlyEnv } from '../core/read-only'
import { applyEdits, bodyOf, planTextDiff } from '../core/body'
import { ROOM_READ_ONLY, SAVED, STALE_COPY } from '@/shared/room'
import { AGENT_COLOR } from '@/shared/log'
import type { ChangeAnchor } from '@/shared/changeRanges'
import { withLive } from './notify'
import type { RoomWrite } from './rooms'

// One room per page: the live Yjs document of its body (`main`). D1 revisions stay the record every reader
// uses; the room is the buffer collaborators type into. Every body write goes through it (see rooms.ts):
// writing `main` to D1 behind its back would fork the two, and pouring D1 text back into the document would
// merge with collaborators' copies of the old one and duplicate the body. A migration run straight on D1 does write
// behind its back: the room then starts over from D1 (`followD1`), never the other way round.

interface RoomEnv extends ReadOnlyEnv { DB: D1Database, LIVE: DurableObjectNamespace, ROOMS: DurableObjectNamespace }

/** Who a revision is attributed to. */
interface Author { userId: string, source: string }
const keyOf = (a: Author) => `${a.userId}\n${a.source}`

/** Set by the Worker on the upgrade request after checking the session and the page's access. */
interface Member { userId: string, canWrite: boolean, stale?: boolean }
const memberOf = (conn: Connection): Member | undefined => (conn.state as { myo?: Member } | null)?.myo

/** Transaction origin of a write D1 already holds; connections are the origin of collaborators' updates. */
const STORED = Symbol('stored')
const LOAD = Symbol('load')
const SYNC_D1 = Symbol('sync-d1')
const KEPT_ASIDE = '没来得及保存的内容：正文同时在别处被修改'

const IDLE_MS = 2000
const MAX_WAIT_MS = 10_000
const AGENT_CURSOR_MS = 10_000
/** A collaborator whose presence was not renewed for this long is gone (clients renew every 15 seconds). */
const PRESENCE_TIMEOUT_MS = 35_000

export class PageRoom extends YServer<RoomEnv> {
  static options = { hibernate: true }

  private text!: Y.Text
  /** Author of the body changes not yet in D1. */
  private pending: Author | null = null
  private firstPendingAt = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private flushing: Promise<unknown> = Promise.resolve()
  /** Writes from the API run one at a time: each builds on the body the one before it left. */
  private writes: Promise<unknown> = Promise.resolve()
  /** The write being saved. The document gets its update only once D1 has it. */
  private writing: { update: Uint8Array, stored: boolean } | null = null
  private cursorTimer: ReturnType<typeof setTimeout> | null = null

  private readonly guard = new WriteGuard(this.env)
  /**
   * Read-only (spec: 2026-12-27-read-only-mode): the room neither reads D1 nor changes its document. What it had not
   * saved stays in its own storage. The variable cannot change under a running object, only under the next one.
   */
  private get frozen() { return !!this.guard.state }
  private get db(): DB { return getDb(guardD1(this.env.DB, this.guard)) }
  private kv(key: string): string | undefined {
    return this.ctx.storage.sql.exec<{ v: string }>('select v from kv where k = ?', key).toArray()[0]?.v
  }
  private setKv(key: string, value: string | null) {
    if (value === null) this.ctx.storage.sql.exec('delete from kv where k = ?', key)
    else this.ctx.storage.sql.exec('insert into kv (k, v) values (?, ?) on conflict(k) do update set v = excluded.v', key, value)
  }

  async onLoad() {
    const sql = this.ctx.storage.sql
    sql.exec('create table if not exists ydoc (id integer primary key autoincrement, data blob not null)')
    sql.exec('create table if not exists kv (k text primary key, v text not null)')
    const doc = this.document
    this.text = doc.getText('main')
    const d1 = this.frozen ? null : await this.d1Main()
    let rows = sql.exec<{ data: ArrayBuffer }>('select data from ydoc order by id').toArray()
    if (d1 && rows.length && !this.ours(d1.sha)) {
      const old = new Y.Doc()
      for (const r of rows) Y.applyUpdate(old, new Uint8Array(r.data))
      const pending = this.kv('pending')
      await this.startOver(old.getText('main').toString(), pending ? JSON.parse(pending) : null, d1.text)
      rows = []
    }
    for (const r of rows) Y.applyUpdate(doc, new Uint8Array(r.data), LOAD)

    // Every update is stored as it arrives, so an evicted room loses nothing typed.
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === LOAD) return
      sql.exec('insert into ydoc (data) values (?)', update)
    })
    // A different author's update closes the previous author's revision first, so revisions never mix them.
    doc.on('beforeTransaction', (tr: Y.Transaction) => {
      const a = this.authorOf(tr.origin)
      if (a && this.pending && keyOf(a) !== keyOf(this.pending)) void this.flushNow()
    })
    this.text.observe((_e, tr) => {
      const a = this.authorOf(tr.origin)
      if (a) this.markPending(a)
    })

    if (!d1) return
    if (!rows.length) {
      doc.transact(() => {
        this.text.insert(0, d1.text)
        doc.getMap('meta').set('gen', ulid())
      }, SYNC_D1)
    }
    this.setKv('sha', d1.sha)
    const pending = this.kv('pending')
    if (pending) this.markPending(JSON.parse(pending))
  }

  /** The body D1 holds now; the text is read only when its hash differs from the one this room last wrote. */
  private async d1Main(): Promise<{ sha: string, text: string }> {
    const [page] = await this.db.select({ sha: t.slot.contentSha1 }).from(t.page)
      .leftJoin(t.slot, and(eq(t.slot.revId, t.page.latestRevId), eq(t.slot.role, 'main'))).where(eq(t.page.id, this.name))
    if (!page) throw new HttpError(404, '页面不存在')
    if (page.sha !== null && this.ours(page.sha)) return { sha: page.sha, text: '' }
    const { shas, slots } = await loadPage(this.db, this.name)
    return { sha: shas.main ?? await sha1(''), text: slots.main ?? '' }
  }

  /** Whether this room wrote that body: the last one it saved, or one it was saving when it was cut off. */
  private ours(sha: string) { return sha === this.kv('sha') || sha === this.kv('saving') }

  /**
   * D1 holds a body this room did not write: forget the document. What it held and never saved becomes a revision.
   * Every copy of the old document is refused from here on, told what of it had been saved.
   */
  private async startOver(text: string, pending: Author | null, now: string) {
    if (pending && text !== now) await keepAside(this.db, this.name, { ...pending, main: text, comment: KEPT_ASIDE })
    const before = this.kv('sha') ?? ''
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec('delete from ydoc')
      this.setKv('pending', null)
      this.setKv('saving', null)
      this.setKv('sha', null)
      this.setKv('before', before)
    })
    for (const conn of this.getConnections()) {
      conn.setState((prev: object | null) => ({ ...prev, myo: { ...memberOf(conn), stale: true } }))
      conn.close(STALE_COPY, before)
    }
  }

  /** Before writing: starts over when D1 was changed behind the room's back. Runs in the `flushing` queue. */
  private async followD1(author: Author | null): Promise<boolean> {
    const d1 = await this.d1Main()
    if (this.ours(d1.sha)) return false
    await this.ctx.blockConcurrencyWhile(async () => {
      await this.startOver(this.text.toString(), author ?? this.pending, d1.text)
      this.pending = null
      if (this.timer) { clearTimeout(this.timer); this.timer = null }
      const old = this.document
      ;(this as { document: Y.Doc }).document = new (old.constructor as new () => typeof old)()
      await this.onStart()
      old.destroy()
    })
    return true
  }

  private authorOf(origin: unknown): Author | null {
    const m = origin && typeof origin === 'object' && 'state' in origin ? memberOf(origin as Connection) : undefined
    return m ? { userId: m.userId, source: 'web' } : null
  }

  private markPending(a: Author) {
    const now = Date.now()
    if (!this.pending) { this.firstPendingAt = now; this.setKv('pending', JSON.stringify(a)) }
    this.pending = a
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flushNow(), Math.max(0, Math.min(IDLE_MS, this.firstPendingAt + MAX_WAIT_MS - now)))
  }

  /**
   * Write the pending author's changes as a revision. The text is read now, before any later update lands. During a
   * write it lacks what is being saved, and storing it as it is would undo that: the write's update is added if it was stored.
   */
  private flushNow(opts: { seal?: boolean } = {}) {
    if (!this.pending || this.frozen) return this.flushing
    const author = this.pending, text = this.text.toString()
    const writing = this.writing, state = writing && Y.encodeStateAsUpdate(this.document)
    this.pending = null
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    this.setKv('pending', null)
    this.flushing = this.flushing
      .then(async () => {
        if (await this.followD1(author)) return
        await this.save(author, writing?.stored ? bodyOf(state!, writing.update) : text, { seal: opts.seal })
      })
      .catch(e => console.error('room flush failed', this.name, e))
    return this.flushing
  }

  private async save(author: Author, text: string, opts: { slots?: RoomWrite['slots'], base?: RoomWrite['base'], forceNew?: boolean, comment?: string, seal?: boolean, onStored?: () => void }): Promise<SaveResult> {
    // Marks a body the document holds. One it only gets in `onStored` must not be marked: a room cut off in between
    // would take D1's body for its own and undo it with the next save, instead of starting over from D1.
    if (!opts.onStored) this.setKv('saving', await sha1(text))
    const live = { hub: this.env.LIVE, rooms: this.env.ROOMS, waitUntil: (p: Promise<unknown>) => this.ctx.waitUntil(p) }
    const res = await withLive(live, () => savePage(this.db, this.name, {
      userId: author.userId, source: author.source, base: opts.base ?? {}, slots: { ...opts.slots, main: text },
      direct: true, forceNew: opts.forceNew, comment: opts.comment, seal: opts.seal,
    }))
    // Before SAVED goes out: clients compare its hash with the text they hold.
    opts.onStored?.()
    if (res.shas.main) this.setKv('sha', res.shas.main)
    this.setKv('saving', null)
    this.broadcastCustomMessage(SAVED + this.kv('sha'))
    this.compact()
    return res
  }

  /** One snapshot instead of every update since the last one. */
  private compact() {
    const sql = this.ctx.storage.sql
    const [{ n }] = sql.exec<{ n: number }>('select count(*) as n from ydoc').toArray()
    if (n < 2) return
    const state = Y.encodeStateAsUpdate(this.document)
    this.ctx.storage.transactionSync(() => {
      sql.exec('delete from ydoc')
      sql.exec('insert into ydoc (data) values (?)', state)
    })
  }

  // ---- writes from the API, MCP and rollback ----

  async onRequest(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname
    if (this.guard.state) {
      const e = new ReadOnlyError(this.guard.state)
      return Response.json({ ok: false, status: e.status, error: e.message, body: e.body }, { status: e.status })
    }
    if (req.method === 'POST' && path === '/untouched') {
      await this.flushNow()
      // Deleted text leaves its items behind, so a body typed and cleared again still has a first one.
      return Response.json({ untouched: this.text._start === null })
    }
    if (req.method !== 'POST' || path !== '/write') return new Response('Not found', { status: 404 })
    try {
      return Response.json({ ok: true, result: await this.write(await req.json()) })
    } catch (e) {
      if (e instanceof HttpError) return Response.json({ ok: false, status: e.status, error: e.message, body: e.body })
      throw e
    }
  }

  private write(w: RoomWrite): Promise<SaveResult> {
    const done = this.writes.then(() => this.writeNow(w))
    this.writes = done.catch(() => {})
    return done
  }

  private async conflict() {
    const page = await loadPage(this.db, this.name)
    return new HttpError(409, '页面已被其他地方修改', { conflict: true, roles: ['main'], revId: page.revId, shas: page.shas, slots: page.slots })
  }

  /**
   * Saved first, then put into the document: a save can be refused (a bad cover, a taken slug, stale properties), and
   * text already in the document would have reached every collaborator and gone out with their next save.
   */
  private async writeNow(w: RoomWrite): Promise<SaveResult> {
    await this.flushNow()
    const followed = this.flushing.then(() => this.followD1(null))
    this.flushing = followed.catch(() => {})
    await followed
    // Read before the text, never between reading it and changing it: someone may type during the wait.
    const [row] = await this.db.select({ contentModel: t.page.contentModel }).from(t.page).where(eq(t.page.id, this.name))
    const current = this.text.toString()
    let next = current
    if (w.edits) next = applyEdits(current, w.edits)
    else if (w.markdown !== undefined) {
      // A whole-body replacement is only safe on the text it was based on.
      // Someone typing during the hash makes the base stale too.
      if ((w.baseMain ?? null) !== await sha1(current) || this.text.toString() !== current) throw await this.conflict()
      next = w.markdown
    }
    const author = { userId: w.userId, source: w.source }
    // What others typed so far is their revision, not this author's.
    void this.flushNow()
    const doc = this.document
    const { update, changes } = planTextDiff(doc, next, row?.contentModel === 'canvas')
    const writing: NonNullable<typeof this.writing> = this.writing = { update, stored: false }
    const onStored = () => { writing.stored = true; Y.applyUpdate(doc, update, STORED) }
    const done = this.flushing.then(async () => {
      // That flush found D1 changed behind the room's back and started over: `next` and the update belong to the old document.
      if (this.document !== doc) throw await this.conflict()
      try {
        return await this.save(author, next, { slots: w.slots, base: w.base, forceNew: w.forceNew, comment: w.comment, seal: w.seal, onStored })
      } catch (e) {
        // It can also fail after D1 took the revision; the document then follows D1.
        const sha = await sha1(next), d1 = await this.d1Main().catch(() => null)
        if (d1?.sha === sha && !this.ours(sha)) { onStored(); this.setKv('sha', sha) }
        throw e
      }
    })
    this.flushing = done.catch(() => {})
    try {
      const res = await done
      if (changes.length && w.cursorName) this.showAgentChanges(w.cursorName, changes)
      return res
    } finally { this.writing = null }
  }

  /** Everything the agent just changed stays selected for a few seconds; it has no connection of its own. */
  private showAgentChanges(name: string, changes: ChangeAnchor[]) {
    const aw = this.document.awareness
    aw.setLocalState({ user: { name, color: AGENT_COLOR, agent: true }, changes })
    this.broadcastAwareness()
    if (this.cursorTimer) clearTimeout(this.cursorTimer)
    this.cursorTimer = setTimeout(() => { aw.setLocalState(null); this.broadcastAwareness() }, AGENT_CURSOR_MS)
  }

  // The base class only relays awareness changes that arrive from connections; the room's own state goes out here.
  private broadcastAwareness() {
    const aw = this.document.awareness
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, 1) // y-protocols messageAwareness
    encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(aw, [aw.clientID]))
    const msg = encoding.toUint8Array(encoder)
    for (const c of this.getConnections()) { try { c.send(msg) } catch { /* closing */ } }
  }

  // ---- connections ----

  onConnect(conn: Connection, ctx: ConnectionContext) {
    if (this.frozen) { setTimeout(() => conn.close(ROOM_READ_ONLY, 'read-only'), 0); return }
    const h = ctx.request.headers
    const member: Member = { userId: h.get('x-myo-user') ?? '', canWrite: h.get('x-myo-write') === '1' }
    // A local copy from another incarnation of this room cannot merge: it would duplicate the body.
    const gen = new URL(ctx.request.url).searchParams.get('gen')
    if (gen && gen !== this.document.getMap('meta').get('gen')) member.stale = true
    conn.setState((prev: object | null) => ({ ...prev, myo: member }))
    this.dropQuietPresence()
    // Closing inside onConnect is lost: the handshake has not completed yet. Close right after it.
    if (member.stale) { setTimeout(() => conn.close(STALE_COPY, this.kv('before') ?? ''), 0); return }
    super.onConnect(conn, ctx)
    if (!this.pending) this.sendCustomMessage(conn, SAVED + this.kv('sha'))
  }

  isReadOnly(conn: Connection) { return !memberOf(conn)?.canWrite }

  handleMessage(conn: Connection, message: WSMessage) {
    // Connected before the deployment that froze the site: sockets outlive it.
    if (this.frozen) { conn.close(ROOM_READ_ONLY, 'read-only'); return }
    if (memberOf(conn)?.stale) return
    super.handleMessage(conn, message)
    this.dropQuietPresence()
  }

  /**
   * Clients renew their awareness state every 15 seconds (client/room.ts); the base class never expires one,
   * so a client that vanished without a close (reload, lost network) would be handed to every newcomer.
   * Checked as messages arrive rather than on a timer, which would keep the room from hibernating.
   */
  private dropQuietPresence() {
    const aw = this.document.awareness
    const now = Date.now()
    const gone = [...aw.meta].filter(([id, m]) => id !== aw.clientID && aw.states.has(id) && now - m.lastUpdated >= PRESENCE_TIMEOUT_MS).map(([id]) => id)
    if (gone.length) awarenessProtocol.removeAwarenessStates(aw, gone, null)
  }

  onClose(conn: Connection, code: number, reason: string, wasClean: boolean) {
    super.onClose(conn, code, reason, wasClean)
    this.left(conn)
  }

  // Clients say so when they leave the page: a socket's close can reach a hibernated room late.
  onCustomMessage(conn: Connection, message: string) {
    if (message === 'leave') this.left(conn)
  }

  /** The writer's last connection is leaving: close their revision so the next visit starts a new one. */
  private left(conn: Connection) {
    const uid = memberOf(conn)?.userId
    if (this.frozen || !uid || [...this.getConnections()].some(c => c.id !== conn.id && c.readyState === WebSocket.OPEN && memberOf(c)?.userId === uid)) return
    if (this.pending?.userId === uid && this.pending.source === 'web') void this.flushNow({ seal: true })
    // The idle flush may have written their changes already.
    else this.flushing = this.flushing.then(() => this.sealOwn(uid)).catch(e => console.error('room seal failed', this.name, e))
  }

  private async sealOwn(userId: string) {
    const [page] = await this.db.select({ rev: t.page.latestRevId }).from(t.page).where(eq(t.page.id, this.name))
    if (!page?.rev) return
    await this.db.update(t.revision).set({ sealed: true })
      .where(and(eq(t.revision.id, page.rev), eq(t.revision.userId, userId), eq(t.revision.source, 'web'), eq(t.revision.sealed, false)))
  }

}
