import { IDBPlusHelper } from 'idb-plus'

// IndexedDB for what must not be lost. The browser may drop a connection under a tab that lives on: iOS kills the
// process that owns the databases while Safari is in the background (WebKit 277615, 273827), and says so only by failing
// the next call, or by never answering it. So every transaction opens again and is tried again.
//
// idb-plus does the retrying and the waiting, but its IDBPlus class must not open these databases. Reopening, it makes a
// database that was deleted meanwhile anew, which brings a signed-out person's text back. It also makes a new database
// as version 2, which tabs on a build that asks for version 1 cannot open.

const { asyncRequest, defaults, waitTx, withRetry } = IDBPlusHelper
export const answer = asyncRequest

const ANSWER_MS = 5_000
class NoAnswer extends Error {}
/** A call that was not answered is not repeated at once: the next one would wait as long. */
function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new NoAnswer('IndexedDB does not answer')), ANSWER_MS) })]).finally(() => clearTimeout(timer))
}

/** One object store in a database of its own. */
export class LocalDb {
  private connection: Promise<IDBDatabase> | undefined
  private queue: Promise<unknown> = Promise.resolve()
  /** It has been there. Missing when opened again, it was deleted. */
  private known = false
  private ended = false

  /**
   * `deleted`: once the database is deleted, from this tab or another, it is never made again, and this is called.
   * Without it a deleted database is made anew. `over`: whether it was deleted before this ever reached it.
   * `lost`: the browser closed the connection by itself.
   */
  constructor(private readonly name: string, private readonly store: string, private readonly keys: IDBObjectStoreParameters, private readonly on: { deleted?: () => void, over?: () => boolean, lost?: () => void } = {}) {}

  /** One transaction. They run in the order asked for: two that failed together could otherwise succeed in reverse, the older value last. */
  run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => Promise<T>): Promise<T> {
    const result = this.queue.then(async () => {
      const r = await withRetry(defaults.retry, async () => {
        try { return { value: await this.once(mode, work) } } catch (error) {
          if (this.ended || error instanceof NoAnswer) return { error }
          throw error
        }
      })
      if ('error' in r) throw r.error
      return r.value
    })
    this.queue = result.catch(() => {})
    return result
  }

  /** After what was asked for so far. Nothing can be asked for any more. */
  close(): Promise<void> {
    return this.queue.then(() => this.end())
  }

  private async once<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => Promise<T>): Promise<T> {
    if (this.ended) throw new Error('database closed')
    const connection = this.connection ??= this.open()
    let over = false, tx: IDBTransaction | undefined
    try {
      return await inTime((async () => {
        const db = await connection
        // An open answered after all, too late: a newer value may be in by now.
        if (over) throw new NoAnswer()
        tx = db.transaction(this.store, mode)
        const out = await work(tx.objectStore(this.store))
        await waitTx(tx)
        return out
      })())
    } catch (e) {
      over = true
      try { tx?.abort() } catch { /* over already */ }
      if (this.connection === connection) this.connection = undefined
      void connection.then(db => db.close(), () => {})
      throw e
    }
  }

  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      // Without a version: whatever is there is opened, and a new one gets version 1, like those of earlier builds.
      const req = indexedDB.open(this.name)
      let deleted = false
      req.onupgradeneeded = () => {
        deleted = !!this.on.deleted && (this.known || !!this.on.over?.())
        // Aborted, the database is not made.
        if (deleted || this.ended) req.transaction!.abort()
        else req.result.createObjectStore(this.store, this.keys)
      }
      req.onsuccess = () => {
        const db = req.result
        this.known = true
        // Whoever deletes it waits for this connection to close.
        db.onversionchange = () => { db.close(); this.connection = undefined; if (this.on.deleted) this.gone() }
        db.onclose = () => this.on.lost?.()
        resolve(db)
      }
      req.onerror = () => { if (deleted) this.gone(); reject(req.error) }
    })
  }

  private gone() {
    if (this.ended) return
    this.end()
    this.on.deleted?.()
  }
  private end() {
    this.ended = true
    void this.connection?.then(db => db.close(), () => {})
    this.connection = undefined
  }
}

/** Deletes a database. One that another tab holds open is left to the browser. */
export const deleteDb = (name: string): Promise<void> => withRetry(defaults.retry, () => inTime(new Promise<void>((resolve, reject) => {
  const req = indexedDB.deleteDatabase(name)
  req.onsuccess = req.onblocked = () => resolve()
  req.onerror = () => reject(req.error)
}))).catch(() => {})

/** The names of this browser's databases, as far as it tells. */
export const dbNames = (): Promise<string[]> => withRetry(defaults.retry, async () => {
  const all = await inTime(indexedDB.databases?.() ?? Promise.resolve([]))
  return all.flatMap(d => d.name ?? [])
}).catch(() => [])
