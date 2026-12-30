import * as Y from 'yjs'
import { LocalDb, answer } from './localDb'

// A body's local copy: its Yjs updates, one per row, in a database of its own.
//
// Yjs calls listeners in the middle of its own bookkeeping. One that throws leaves the document calling nobody from then
// on, neither this copy nor the room, so the update listener only notes what there is to write.

/** Rows are merged into one from this many on. */
const MERGE_ROWS = 500
/** The page opens without its copy after this long; the copy comes in later. */
const OPEN_MS = 2_000
const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000]

/** Which incarnation of the body a document is (server/live/room.ts). Two merged together double the text. */
export const genOf = (doc: Y.Doc) => doc.getMap('meta').get('gen') as string | undefined

const CLEARED = 'myo-bodies-cleared'
/** Someone signs out, and the copies are about to be deleted: a tab that never got to open its own must not make it afterwards. */
export const noteCleared = () => { try { localStorage.setItem(CLEARED, String(Date.now())) } catch { /* full */ } }
const clearedSince = (at: number) => { try { return Number(localStorage.getItem(CLEARED)) > at } catch { return false } }

const apply = (doc: Y.Doc, rows: Uint8Array[], origin?: unknown) =>
  Y.transact(doc, () => { for (const r of rows) Y.applyUpdate(doc, r) }, origin, false)

export interface BodyStoreHooks {
  /**
   * The copy came after the document had gone on without it; it is applied right after this. False: it is of another
   * document, and this one takes its place.
   */
  late?: (copy: Y.Doc) => boolean
  /** `stored` is another, or a late copy is in. */
  changed?: () => void
}

export class BodyStore {
  /** True once the copy is in the document. False: it cannot be read, or not yet, and comes in when it can. Never fails. */
  readonly ready: Promise<boolean>
  /** Whether this device takes what is written. */
  stored = true

  private readonly db: LocalDb
  private readonly settle: (loaded: boolean) => void
  private openedWithout = false
  /** The copy is in, or it was replaced. */
  loaded = false
  private readonly since = Date.now()
  /** The connection whose database is known to hold this document. */
  private checked: IDBDatabase | undefined
  /** It has had rows. */
  private had = false
  /** Updates the database does not have. */
  private updates: Uint8Array[] = []
  /** It may lack more than those: the next write is the whole document. */
  private gap = false
  /** What it has is of another document. */
  private replace = false
  private writing: Promise<void> | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private failures = 0
  private leaving = false
  private ended = false

  constructor(name: string, private readonly doc: Y.Doc, private readonly on: BodyStoreHooks = {}) {
    this.db = new LocalDb(name, 'updates', { autoIncrement: true }, {
      deleted: () => this.stop(),
      over: () => clearedSince(this.since),
      lost: () => { this.gap = true; this.flush() },
    })
    let settle!: (loaded: boolean) => void
    this.ready = new Promise(resolve => { settle = resolve })
    const patience = setTimeout(() => this.settle(false), OPEN_MS)
    this.settle = loaded => { clearTimeout(patience); if (!loaded && !this.loaded) this.openedWithout = true; settle(loaded) }
    doc.on('update', this.note)
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.wake)
    this.flush()
  }

  /** Writes what is left, and closes. The document may be destroyed meanwhile. */
  async destroy(): Promise<void> {
    this.doc.off('update', this.note)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.wake)
    this.leaving = true
    clearTimeout(this.timer)
    this.settle(false)
    await this.writing
    this.flush()
    await this.writing
    this.ended = true
    await this.db.close()
  }

  private readonly note = (update: Uint8Array, origin: unknown) => {
    if (origin === this || this.ended) return
    if (this.loaded && !this.gap) this.updates.push(update)
    else this.gap = true
    if (!this.timer) queueMicrotask(() => this.flush())
  }

  private readonly wake = () => { if (document.visibilityState === 'visible') this.flush() }

  private get waiting() { return !this.ended && (this.gap || !!this.updates.length || (!this.loaded && !this.leaving)) }

  private flush() {
    if (this.writing || !this.waiting) return
    clearTimeout(this.timer)
    this.timer = undefined
    this.writing = (async () => {
      try {
        // Nothing is written before the copy is read: it may be of another document.
        while (this.waiting) await (this.loaded ? this.write() : this.load())
        this.failures = 0
        if (!this.ended) this.tell(true)
      } catch {
        this.settle(false)
        if (this.ended) return
        this.tell(false)
        if (!this.leaving) this.timer = setTimeout(() => { this.timer = undefined; this.flush() }, RETRY_MS[Math.min(this.failures++, RETRY_MS.length - 1)])
      }
    })().finally(() => { this.writing = null })
  }

  /** For good: what is there now, or nothing, is not this document's any more. */
  private stop() {
    this.ended = true
    clearTimeout(this.timer)
    this.settle(false)
    this.tell(false)
  }

  private tell(stored: boolean) {
    if (this.stored === stored) return
    this.stored = stored
    this.on.changed?.()
  }

  private async load() {
    const rows = await this.db.run('readonly', async s => { const r = await answer<Uint8Array[]>(s.getAll()); this.checked = s.transaction.db; return r })
    this.had = !!rows.length
    const late = this.openedWithout
    if (late && rows.length && this.on.late) {
      const copy = new Y.Doc()
      apply(copy, rows)
      this.replace = !this.on.late(copy)
      copy.destroy()
    }
    if (this.replace) this.gap = true
    else apply(this.doc, rows, this)
    this.loaded = true
    this.settle(true)
    if (late) this.on.changed?.()
  }

  private async write() {
    const whole = this.gap, replace = this.replace
    const row = whole ? Y.encodeStateAsUpdate(this.doc) : Y.mergeUpdates(this.updates)
    this.updates = []
    this.gap = false
    try {
      const ours = await this.db.run('readwrite', async s => {
        if (replace) await answer(s.clear())
        // While the connection was gone, another tab may have deleted the database and made it anew for another incarnation.
        else if (s.transaction.db !== this.checked && !await this.isOurs(s)) return false
        this.checked = s.transaction.db
        await answer(s.add(row))
        if (!whole && await answer(s.count()) < MERGE_ROWS) return true
        // Other tabs write here too: what is merged is what is stored, not this tab's document.
        const all = new Y.Doc()
        apply(all, await answer<Uint8Array[]>(s.getAll()))
        await answer(s.clear())
        await answer(s.add(Y.encodeStateAsUpdate(all)))
        all.destroy()
        return true
      })
      if (!ours) { this.stop(); void this.db.close(); return }
      this.had = true
      this.replace = false
    } catch (e) {
      // It may have been written all the same; twice does no harm.
      this.updates = []
      this.gap = true
      throw e
    }
  }

  private async isOurs(s: IDBObjectStore) {
    const rows = await answer<Uint8Array[]>(s.getAll())
    if (!rows.length) return !this.had
    const there = new Y.Doc()
    apply(there, rows)
    const gen = genOf(there), mine = genOf(this.doc)
    there.destroy()
    return !gen || !mine || gen === mine
  }
}
