import { BUILD } from '@/shared/build'
import { inSafeMode } from '@/shared/safe-mode'

// What the tab last read of its shell and pages, kept in IndexedDB so a reload shows them before the server
// answers (spec: 2026-12-24-page-load). Only ever a stand-in: whatever comes from here is read again.
// One account's data at a time: signing out, the login page and a different account answering all clear it.

const DB = 'myo-pages'
/** Rows kept of each kind: pages (and the shell), and views, whose keys start with VIEW. */
const MAX_ROWS = 100
export const VIEW = 'view:'
/** A start waits this long for the copy at most. */
const READ_MS = 200

interface Row { key: string, build: string, at: number, value: unknown }

let opening: Promise<IDBDatabase> | null = null
function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore('rows', { keyPath: 'key' }).createIndex('at', 'at')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return opening
}
/** The browser may drop the connection while the tab lives on (localDb.ts); then it is opened once more. */
async function begin(mode: IDBTransactionMode) {
  try { return (await open()).transaction('rows', mode) } catch { opening = null; return (await open()).transaction('rows', mode) }
}
const done = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = tx.onerror = () => reject(tx.error) })

/** Rows by key; undefined for those missing, written by another build, or not read in time. */
export async function readCopies(keys: string[]): Promise<unknown[]> {
  const none = keys.map(() => undefined)
  if (inSafeMode()) return none
  const read = (async () => {
    const store = (await begin('readonly')).objectStore('rows')
    return Promise.all(keys.map(k => new Promise<unknown>((resolve, reject) => {
      const req = store.get(k)
      req.onsuccess = () => { const row = req.result as Row | undefined; resolve(row?.build === BUILD ? row.value : undefined) }
      req.onerror = () => reject(req.error)
    })))
  })()
  return Promise.race([read, new Promise<unknown[]>(r => setTimeout(() => r(none), READ_MS))]).catch(() => none)
}

/** Set once this tab cleared the copies: an answer still on its way must not write them back. */
let closed = false

export async function writeCopy(key: string, value: unknown) {
  if (closed) return
  try {
    const tx = await begin('readwrite'), store = tx.objectStore('rows')
    store.put({ key, build: BUILD, at: Date.now(), value } satisfies Row)
    // A page with ten views must not push out ten pages: each kind is counted, and trimmed, by itself.
    const isView = key.startsWith(VIEW), views = store.count(IDBKeyRange.bound(VIEW, VIEW + '\uffff')), all = store.count()
    all.onsuccess = () => {
      let extra = (isView ? views.result : all.result - views.result) - MAX_ROWS
      if (extra <= 0) return
      const oldest = store.index('at').openCursor()
      oldest.onsuccess = () => { const c = oldest.result; if (!c || extra <= 0) return; if (String(c.primaryKey).startsWith(VIEW) === isView) { c.delete(); extra-- } c.continue() }
    }
    await done(tx)
  } catch { /* storage off or full: the next reload waits for the server */ }
}
export async function dropCopy(key: string) {
  try { const tx = await begin('readwrite'); tx.objectStore('rows').delete(key); await done(tx) } catch { /* as above */ }
}

/** `reopen`: this tab goes on as whoever signs in next. */
export async function clearCopies(reopen = false) {
  closed = true
  try { const tx = await begin('readwrite'); tx.objectStore('rows').clear(); await done(tx) } catch { /* nothing was stored */ }
  if (reopen) closed = false
}
