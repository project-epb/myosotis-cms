import { beforeEach, expect, test } from 'bun:test'
import * as Y from 'yjs'
import { BodyStore, noteCleared } from '../src/client/bodyStore'
import { stubGlobals } from './globals'

// As much of IndexedDB as the store uses. `down`: nothing opens. `drop()`: the browser closed every connection, without a word.
const dbs = new Map<string, Uint8Array[]>()
let connections = new Set<any>(), down = false
const later = (f: () => void) => setTimeout(f)
const drop = () => { connections.forEach(c => { c.closed = true }); connections.clear() }

function transaction(name: string, db: unknown) {
  const tx: any = { db }
  let rows = [...dbs.get(name)!], asked = 0, over = false
  const request = (run: () => unknown) => {
    const req: any = {}
    asked++
    later(() => {
      if (over) return
      req.result = run()
      req.onsuccess?.()
      later(() => { if (!--asked && !over) { over = true; dbs.set(name, rows); tx.oncomplete?.() } })
    })
    return req
  }
  tx.abort = () => { if (over) throw new Error('over'); over = true }
  tx.objectStore = () => ({
    transaction: tx,
    add: (row: Uint8Array) => request(() => { rows = [...rows, row] }), getAll: () => request(() => rows), count: () => request(() => rows.length), clear: () => request(() => { rows = [] }),
  })
  return tx
}
stubGlobals({
  indexedDB: {
    open(name: string) {
      const req: any = {}
      later(() => {
        const fail = () => { req.error = new Error('cannot open'); req.onerror() }
        if (down) return fail()
        const db = { closed: false, close() { db.closed = true; connections.delete(db) }, createObjectStore() {}, transaction() { if (db.closed) throw new DOMException('closing', 'InvalidStateError'); return transaction(name, db) }, name } as any
        req.result = db
        if (!dbs.has(name)) {
          let aborted = false
          req.transaction = { abort: () => { aborted = true } }
          req.onupgradeneeded()
          if (aborted) return fail()
          dbs.set(name, [])
        }
        connections.add(db)
        req.onsuccess()
      })
      return req
    },
    deleteDatabase(name: string) {
      connections.forEach(c => { if (c.name === name) c.onversionchange?.() })
      dbs.delete(name)
    },
  },
})
const local = new Map<string, string>()
stubGlobals({ localStorage: { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => { local.set(k, v) } } })
beforeEach(() => { dbs.clear(); local.clear(); drop(); down = false })

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
/** Longer than a transaction and its quick retries; shorter than the store's own next try. */
const SOON = 200
const stored = () => { const doc = new Y.Doc(); for (const r of dbs.get('b') ?? []) Y.applyUpdate(doc, r); return doc.getText('main').toString() }
async function open(on?: ConstructorParameters<typeof BodyStore>[2]) {
  const doc = new Y.Doc(), text = doc.getText('main'), store = new BodyStore('b', doc, on)
  const loaded = await store.ready
  return { doc, text, store, loaded, type: (s: string) => text.insert(text.length, s) }
}

test('a dead connection loses nothing, and the document goes on calling its listeners', async () => {
  const { doc, type, store } = await open()
  let heard = 0
  doc.on('update', () => { heard++ })
  type('a')
  await wait(SOON)
  drop()
  type('b'); type('c')
  expect(heard).toBe(3)
  await wait(SOON)
  expect(stored()).toBe('abc')
  expect(store.stored).toBe(true)
})

test('what could not be written is made up for without another keystroke', async () => {
  let said = 0
  const { type, store } = await open({ changed: () => { said++ } })
  type('a')
  await wait(SOON)
  drop(); down = true
  type('b')
  await wait(SOON)
  type('c')
  expect([store.stored, said]).toEqual([false, 1])
  await wait(SOON)
  down = false
  await wait(1_200)
  expect(stored()).toBe('abc')
  expect([store.stored, said]).toEqual([true, 2])
})

test.each([['told', false], ['with a dead connection, so not told', true]])('a deleted copy is not made again: %s', async (_, dead) => {
  const { type, store } = await open()
  type('secret')
  await wait(SOON)
  if (dead) drop()
  indexedDB.deleteDatabase('b')
  expect(store.stored).toBe(dead)
  type(' more')
  await wait(SOON)
  await store.destroy()
  expect([...dbs.keys()]).toEqual([])
  expect(store.stored).toBe(false)
})

test('a copy not opened before signing out is not made afterwards', async () => {
  down = true
  const { type, store } = await open()
  type('secret')
  noteCleared()
  down = false
  await wait(1_200)
  expect([...dbs.keys()]).toEqual([])
  expect(store.stored).toBe(false)
})

test('a tab whose connection died does not write into a copy made anew for another incarnation', async () => {
  const born = (gen: string) => { const doc = new Y.Doc(); doc.getMap('meta').set('gen', gen); doc.getText('main').insert(0, 'hello'); return Y.encodeStateAsUpdate(doc) }
  dbs.set('b', [born('A')])
  const { type, store } = await open()
  drop()
  dbs.set('b', [born('B')])
  type(' more')
  await wait(SOON)
  expect(stored()).toBe('hello')
  expect(store.stored).toBe(false)
})

test('leaving the page writes what is still waiting', async () => {
  const { doc, type, store } = await open()
  type('a')
  drop(); down = true
  type('b')
  await wait(SOON)
  down = false
  const left = store.destroy()
  doc.destroy()
  await left
  expect(stored()).toBe('ab')
})

test('a copy that comes late joins its document, and gives way to another one', async () => {
  const first = await open()
  first.type('old')
  await first.store.destroy()
  for (const same of [true, false]) {
    down = true
    const { text, type, loaded, store } = await open({ late: copy => { expect(copy.getText('main').toString()).toBe('old'); return same } })
    expect(loaded).toBe(false)
    type('new')
    down = false
    await wait(1_200)
    expect([...text.toString()].sort().join('')).toBe(same ? 'delnow' : 'enw')
    expect(stored()).toBe(text.toString())
    await store.destroy()
    if (same) { dbs.clear(); const again = await open(); again.type('old'); await again.store.destroy() }
  }
})

test('merging many rows keeps what another tab wrote', async () => {
  const { type } = await open()
  const other = new Y.Doc()
  other.on('update', u => dbs.get('b')!.push(u))
  for (let i = 0; i < 499; i++) other.getText('main').insert(0, 'x')
  type('mine')
  await wait(SOON)
  expect(dbs.get('b')!.length).toBe(1)
  expect(stored().replace('mine', '')).toBe('x'.repeat(499))
})
