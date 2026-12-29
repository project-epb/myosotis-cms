import { Database } from 'bun:sqlite'
import { beforeEach, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import type { DB } from '../src/server/db'
import { levelOf, personReader } from '../src/server/core/access'
import { queryRows } from '../src/server/core/collections'
import { appendRows, applyChange, memberChange, rereadLater, type MemberChange, type RowList, type RowRules } from '../src/client/liveRows'
import type { ViewRow } from '../src/client/api'
import type { LiveMessage } from '../src/client/live'
import { matchesFilters } from '../src/shared/row-filter'
import { sortText } from '../src/shared/row-order'
import type { CollectionSchema, FilterOp, PropType, Props, PropValue, ViewFilter, ViewSort } from '../src/shared/model'

const options = ['b', 'a', '猫', 'B', ''].map((name, i) => ({ id: `o${i}`, name, color: 'gray' }))
const types: PropType[] = ['text', 'number', 'checkbox', 'date', 'url', 'select', 'multi_select', 'files', 'relation']
const schema: CollectionSchema = { properties: types.map(type => ({ id: type, name: type, type, ...(type === 'select' || type === 'multi_select' ? { options } : {}) })) }
const SORTABLE = [...types, 'sys.title', 'sys.created', 'sys.updated', 'sys.images', 'sys.icon']

// The same runs every time: a failure can be looked into.
let seed = 1
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
const int = (n: number) => Math.floor(random() * n), pick = <T>(xs: T[]) => xs[int(xs.length)]
const some = <T>(xs: T[]) => xs.filter(() => random() < 0.4)
// An emoji sorts after U+FF5E by code point, before it by UTF-16 unit.
const texts = ['', 'a', 'A', 'ab', 'b', '10', '9', '猫', '～', '😀', '😀a', 'é']
const VALUES: Record<string, () => PropValue> = {
  text: () => pick(texts), url: () => pick(texts), number: () => pick([0, -1, 2, 10, 1.5]), checkbox: () => random() < 0.5,
  date: () => ({ start: pick(['2026-01-02', '2025-12-31', '2026-01-02 10:00']) }), select: () => pick(options).id,
  multi_select: () => some(options).map(o => o.id), files: () => some(['f1', 'f2', 'f3']), relation: () => some(['r1', 'r2', 'r3']), 'sys.icon': () => pick(['😀', '～']),
}

let sqlite: Database, db: DB, n = 0
beforeEach(() => {
  sqlite = new Database(':memory:')
  for (const f of readdirSync('migrations').filter(f => f.endsWith('.sql')).sort()) sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db = drizzle(sqlite) as unknown as DB
  n = 0
})
const setKey = (id: string, key: string) => sqlite.query('update page set sort_key = ? where id = ?').run(key, id)
function setProps(id: string, props: Props) {
  sqlite.query('delete from prop_value where page_id = ?').run(id)
  for (const [prop, v] of Object.entries(props)) {
    const { text, num } = sortText(v, schema.properties.find(p => p.id === prop))
    sqlite.query('insert into prop_value values (?, ?, ?, ?, ?)').run(id, prop, JSON.stringify(v), text, num)
  }
}
const someProps = (): Props => Object.fromEntries(Object.entries(VALUES).flatMap(([k, v]) => random() < 0.3 ? [] : [[k, random() < 0.1 ? null : v()]]))
/** Few different values, so that ties and the manual order come into play. */
function add(props = someProps(), title = pick(texts)) {
  const id = `m${++n}`
  sqlite.query(`insert into page (id, parent_id, kind, workspace_id, title, sort_key, created_at, updated_at, image_count) values (?, 'C', 'page', 'W', ?, ?, ?, ?, ?)`)
    .run(id, title, `${String.fromCharCode(65 + int(26))}${String(n).padStart(4, '0')}`, int(4), int(4), int(4))
  setProps(id, props)
  return id
}
const remove = (id: string) => sqlite.query('update page set deleted_at = 1 where id = ?').run(id)
const read = async (sorts: ViewSort[], limit?: number, offset = 0, filters: ViewFilter[] = []) => queryRows(db, 'C', schema, { sorts, limit, offset, filters }) as Promise<{ rows: ViewRow[], total: number }>
const rowOf = async (id: string) => (await read([])).rows.find(r => r.id === id)!
const ids = (rows: { id: string }[]) => rows.map(r => r.id)
const open = async (sorts: ViewSort[], limit: number, filters?: ViewFilter[]): Promise<RowList> => { const { rows, total } = await read(sorts, limit, 0, filters); return { rows, total, all: total } }
const rules = (sorts: ViewSort[], more: Partial<RowRules> = {}): RowRules => ({ filters: [], sorts, schema, loose: new Set(), appended: new Set(), ...more })
const filters = [{ property: 'text', op: 'is' as const, value: 'a' }]

/** What a reload would show in place of the list. */
async function expectAsRead(list: RowList, sorts: ViewSort[]) {
  const { rows, total } = await read(sorts, Math.max(1, list.rows.length))
  expect(ids(list.rows)).toEqual(ids(rows).slice(0, list.rows.length))
  expect(list.total).toBe(total)
}

describe('rows placed by the page are where SQL sorts them', () => {
  const orders = [...SORTABLE.flatMap(property => (['asc', 'desc'] as const).map((direction): ViewSort[] => [{ property, direction }])), [],
    ...Array.from({ length: 12 }, () => Array.from({ length: 2 + int(2) }, (): ViewSort => ({ property: pick(SORTABLE), direction: pick(['asc', 'desc']) })))]
  for (const [i, sorts] of orders.entries()) test(`${i}: ${sorts.map(s => `${s.property} ${s.direction}`).join(', ') || 'manual'}`, async () => {
    for (let k = 0; k < 25; k++) add()
    for (const limit of [8, 100]) {
      const r = rules(sorts)
      let list = await open(sorts, limit)
      for (let k = 0; k < 25; k++) {
        const members = ids((await read([])).rows), roll = random()
        let change: MemberChange
        if (roll < 0.6) change = { kind: 'joined', row: await rowOf(add()), seen: true }
        else if (roll < 0.8) { const id = pick(members); remove(id); change = { kind: 'left', id, seen: true } }
        else { const id = pick(members), sortKey = `${String.fromCharCode(65 + int(26))}x${k}${limit}`; setKey(id, sortKey); change = { kind: 'placed', id, sortKey } }
        const next = applyChange(list, change, r)
        // Only a member moved from beyond the loaded rows needs a read: nothing here says what it holds.
        if (next.doubt) { expect(change.kind).toBe('placed'); list = await open(sorts, Math.max(1, list.rows.length)) } else list = next.list
        await expectAsRead(list, sorts)
      }
      // The rest, page by page: nothing left out, nothing twice.
      while (list.rows.length < list.total) {
        const page = await read(sorts, 8, Math.max(0, list.rows.length - 1))
        list = { ...list, rows: appendRows(list.rows, page.rows, list.rows.at(-1)?.id)! }
      }
      expect(ids(list.rows)).toEqual(ids((await read(sorts)).rows))
    }
  })
})

describe('a pushed row passes the filters when SQL lets it through', () => {
  const OPS: FilterOp[] = ['is', 'is_not', 'contains', 'empty', 'not_empty', 'gt', 'lt']
  // Of every property's kind, so that values of the wrong type are asked for too.
  const WANTED: unknown[] = [undefined, null, '', ...texts, 0, 2, '2', '1.5', '-1', 'x1', true, false, 'O', 'É', 'o0', 'o1', 'o2', 'gone', 'f1', 'r2', '2026-01-02', '2025-12-31', '{"start":"2025-12-31"}', '["o1"]']
  const wanted = (op: FilterOp) => (op === 'is' || op === 'is_not' || op === 'contains') && random() < 0.4 ? Array.from({ length: int(4) }, () => pick(WANTED)) : pick(WANTED)
  // Left over from another type, until the conversion gets to them.
  const strays: PropValue[] = [null, '', 'a', '2', 0, 2, true, false, [], ['o1'], ['a', 'f1'], { start: '2025-12-31' }]
  const mixed = (): Props => Object.fromEntries(Object.entries(VALUES).flatMap(([k, v]) => { const x = random(); return x < 0.2 ? [] : [[k, x < 0.4 ? pick(strays) : v()]] }))

  for (const property of [...types, 'sys.title', 'sys.images', 'sys.created', 'sys.icon', 'gone']) test(property, async () => {
    for (let k = 0; k < 60; k++) add(mixed())
    const { rows } = await read([])
    let passed = 0
    for (const op of OPS) for (let k = 0; k < 60; k++) {
      const filters: ViewFilter[] = [{ property, op, value: wanted(op) }]
      const sql = ids((await read([], undefined, 0, filters)).rows), ours = ids(rows.filter(r => matchesFilters(r, filters, schema)))
      expect({ filters, rows: ours }).toEqual({ filters, rows: sql })
      passed += sql.length
    }
    expect(passed).toBeGreaterThan(0)
  })
  test('a member without a number is not equal to any', async () => {
    const [none, two] = [add({}), add({ number: 2 })], { rows } = await read([])
    for (const value of ['2', ['2', '3']]) {
      const filters: ViewFilter[] = [{ property: 'number', op: 'is_not', value }]
      expect(ids((await read([], undefined, 0, filters)).rows)).toEqual([none])
      expect(ids(rows.filter(r => matchesFilters(r, filters, schema)))).toEqual([none])
    }
    expect(ids((await read([], undefined, 0, [{ property: 'number', op: 'is', value: '2' }])).rows)).toEqual([two])
  })
  test('several filters all have to hold', async () => {
    for (let k = 0; k < 60; k++) add()
    const { rows } = await read([])
    for (let k = 0; k < 100; k++) {
      const filters = Array.from({ length: 2 }, (): ViewFilter => { const op = pick(OPS); return { property: pick(SORTABLE), op, value: wanted(op) } })
      expect({ filters, rows: ids(rows.filter(r => matchesFilters(r, filters, schema))) }).toEqual({ filters, rows: ids((await read([], undefined, 0, filters)).rows) })
    }
  })
})

describe('what a change does to the list', () => {
  const manual = async (limit: number) => { for (let k = 0; k < 6; k++) setKey(add({}), `b${k}`); return open([], limit) }

  test('beyond the loaded rows a new member only counts, an old one does nothing', async () => {
    const list = await manual(3), row = { ...list.rows[0], id: 'x', sortKey: 'z' }
    expect(applyChange(list, { kind: 'joined', row, seen: true }, rules([]))).toEqual({ list: { ...list, total: 7, all: 7 }, doubt: null })
    expect(applyChange(list, { kind: 'saved', row, seen: true }, rules([]))).toEqual({ list, doubt: null })
    expect(applyChange(list, { kind: 'left', id: 'm6', seen: true }, rules([]))).toEqual({ list: { ...list, total: 5, all: 5 }, doubt: null })
  })
  test('right after the counts were read, a change beyond the loaded rows may be in them already', async () => {
    const list = await manual(3), row = { ...list.rows[0], id: 'x', sortKey: 'z' }, fresh = rules([], { fresh: true })
    expect(applyChange(list, { kind: 'joined', row, seen: true }, fresh).doubt).toBe('total')
    expect(applyChange(list, { kind: 'left', id: 'm6', seen: true }, fresh).doubt).toBe('total')
    // With every row loaded, one that is not among them was not counted.
    expect(applyChange(await open([], 100), { kind: 'joined', row, seen: true }, fresh).doubt).toBeNull()
  })
  test('a member that came with a later page is counted once', async () => {
    const list = await manual(3), appended = new Set(['m3'])
    const first = applyChange(list, { kind: 'joined', row: list.rows[2], seen: true }, rules([], { appended }))
    expect(first.list.total).toBe(7)
    expect(applyChange(first.list, { kind: 'joined', row: list.rows[2], seen: true }, rules([], { appended })).list.total).toBe(7)
  })
  test('a new member read before it had its values goes to its place once they arrive', async () => {
    const sorts: ViewSort[] = [{ property: 'number', direction: 'asc' }]
    add({ number: 1 }); add({ number: 3 })
    const id = add({}), list = await open(sorts, 100)
    expect(ids(list.rows)).toEqual(['m1', 'm2', id])
    setProps(id, { number: 2 })
    const next = applyChange(list, { kind: 'joined', row: await rowOf(id), seen: true }, rules(sorts)).list
    expect(ids(next.rows)).toEqual(['m1', id, 'm2'])
    expect(next.total).toBe(3)
  })
  test('a row edited in place stays there, and others are placed as if it were not', async () => {
    const sorts: ViewSort[] = [{ property: 'number', direction: 'asc' }], r = rules(sorts)
    for (const number of [1, 2, 3, 4]) add({ number })
    let list = await open(sorts, 100)
    setProps('m1', { number: 9 })
    list = applyChange(list, { kind: 'saved', row: await rowOf('m1'), seen: true }, r).list
    expect(ids(list.rows)).toEqual(['m1', 'm2', 'm3', 'm4'])
    list = applyChange(list, { kind: 'joined', row: await rowOf(add({ number: 2.5 })), seen: true }, r).list
    expect(ids(list.rows)).toEqual(['m1', 'm2', 'm5', 'm3', 'm4'])
  })
  test('a member sorted among the loaded rows by an edit joins them without being counted again', async () => {
    const sorts: ViewSort[] = [{ property: 'number', direction: 'asc' }]
    for (const number of [1, 2, 3, 4]) add({ number })
    const list = await open(sorts, 2)
    setProps('m4', { number: 0 })
    expect(applyChange(list, { kind: 'saved', row: await rowOf('m4'), seen: true }, rules(sorts))).toMatchObject({ list: { rows: [{ id: 'm4' }, { id: 'm1' }, { id: 'm2' }], total: 4 }, doubt: null })
  })
  test('with filters: only what passes is put in, and both counts follow', async () => {
    for (const text of ['a', 'b', 'a', 'b', 'a']) setKey(add({ text }), `k${n}`)
    const r = rules([], { filters }), list = { ...await open([], 100, filters), all: 5 }
    expect(ids(list.rows)).toEqual(['m1', 'm3', 'm5'])
    const joined = async (text: string, key: string): Promise<MemberChange> => { const id = add({ text }); setKey(id, key); return { kind: 'joined', row: await rowOf(id), seen: true } }
    const some = applyChange(list, await joined('a', 'k2x'), r)
    expect([ids(some.list.rows), some.list.total, some.list.all, some.doubt]).toEqual([['m1', 'm6', 'm3', 'm5'], 4, 6, null])
    expect(applyChange(list, await joined('b', 'k2y'), r)).toEqual({ list: { ...list, all: 6 }, doubt: null })
    // Edited until it passes: with every match loaded it was not one before. Otherwise it may have been counted.
    setProps('m2', { text: 'a' })
    const edited: MemberChange = { kind: 'saved', row: await rowOf('m2'), seen: true }
    expect(applyChange(list, edited, r)).toMatchObject({ list: { rows: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }, { id: 'm5' }], total: 4, all: 5 }, doubt: null })
    expect(applyChange({ ...list, total: 9 }, edited, r).doubt).toBe('rows')
    // Edited until it no longer passes, it stays, and no longer counts as a place in the server's order.
    setProps('m3', { text: 'b' })
    expect(applyChange(list, { kind: 'saved', row: await rowOf('m3'), seen: true }, r).list).toMatchObject({ rows: [{ id: 'm1' }, { id: 'm3' }, { id: 'm5' }], total: 3 })
    expect([...r.loose]).toEqual(['m3'])
  })
  test('with filters, what leaves is taken out', async () => {
    const list = await manual(6), r = rules([], { filters })
    expect(applyChange({ ...list, all: 9 }, { kind: 'left', id: 'm2', seen: null }, r)).toMatchObject({ list: { total: 5, all: 8 }, doubt: null })
    expect(applyChange({ ...list, all: 9 }, { kind: 'left', id: 'x', seen: true }, r)).toMatchObject({ list: { total: 6, all: 8 }, doubt: null })
  })
  test('what the viewer may not see, or a message does not tell, is not put in', async () => {
    const list = await manual(6), row = { ...list.rows[0], id: 'x' }, select: ViewSort[] = [{ property: 'select', direction: 'asc' }]
    expect(applyChange(list, { kind: 'joined', row, seen: false }, rules([]))).toEqual({ list, doubt: null })
    expect(applyChange(list, { kind: 'joined', row, seen: null }, rules([]))).toEqual({ list, doubt: 'rows' })
    expect(applyChange(list, { kind: 'joined', row: { ...row, sortKey: undefined }, seen: true }, rules([])).doubt).toBe('rows')
    expect(applyChange(list, { kind: 'joined', row: { ...row, props: { select: 'new' } }, seen: true }, rules(select)).doubt).toBe('rows')
  })
  test('a member the viewer may no longer see is taken out', async () => {
    const m = add({ text: 'a' }); add({ text: 'a' })
    const list = await open([], 5), change: MemberChange = { kind: 'saved', row: await rowOf(m), seen: false }
    remove(m)
    const next = applyChange(list, change, rules([]))
    await expectAsRead(next.list, [])
    expect(next.doubt).toBeNull()
    expect(applyChange({ rows: [], total: 0, all: 2 }, change, rules([], { filters })).doubt).toBe('total')
  })
  test('a board keeps to its size, and rereads when cards beyond it could move up', async () => {
    const list = await manual(3), r = rules([], { max: 3 })
    const next = applyChange(list, { kind: 'joined', row: { ...list.rows[0], id: 'x', sortKey: 'a' }, seen: true }, r)
    expect([ids(next.list.rows), next.list.total, next.doubt]).toEqual([['x', 'm1', 'm2'], 7, null])
    expect(applyChange(list, { kind: 'left', id: 'm1', seen: true }, r).doubt).toBe('rows')
  })
  test('a page that starts too late is refused', async () => {
    const { rows } = await manual(6)
    expect(appendRows(rows.slice(0, 3), rows.slice(3), 'm3')).toBeNull()
    expect(ids(appendRows(rows.slice(0, 3), rows.slice(1), 'm3')!)).toEqual(ids(rows))
  })
})

describe('what a message means', () => {
  const me = { id: 'me', role: 'owner' }, seen = { memberAccess: 1, isPublic: false }, row = { id: 'x' } as ViewRow
  const of = (m: Partial<LiveMessage>, viewer: { id: string, role: string | undefined } = me) => memberChange({ type: 'tree', pageId: 'x', ...m }, 'C', viewer)

  test('by where the page was and is', () => {
    expect(of({ move: { from: 'A', to: 'B' }, seen })).toBeNull()
    expect(of({ move: { from: null } })).toBeNull()
    expect(of({ move: {} })).toBeNull()
    expect(of({ move: { from: 'C', to: 'B' }, seen })).toEqual({ kind: 'left', id: 'x', seen: true })
    expect(of({ move: { from: 'C' }, seen })).toEqual({ kind: 'left', id: 'x', seen: true })
    expect(of({ move: { from: 'A', to: 'C' }, seen, row })).toEqual({ kind: 'joined', row, seen: true })
    expect(of({ move: { to: 'C' }, seen, row })).toEqual({ kind: 'joined', row, seen: true })
    expect(of({ move: { from: 'C', to: 'C' }, sortKey: 'k' })).toEqual({ kind: 'placed', id: 'x', sortKey: 'k' })
    expect(of({ type: 'page', parentId: 'C', row, seen, created: true })).toEqual({ kind: 'joined', row, seen: true })
    expect(of({ type: 'page', parentId: 'C', row, seen })).toEqual({ kind: 'saved', row, seen: true })
    expect(of({ type: 'page', parentId: 'B', row, seen })).toBeNull()
  })
  test('messages of an older deployment leave it open', () => {
    expect(of({})).toEqual({ kind: 'unknown' })
    expect(of({ parentId: 'C' })).toEqual({ kind: 'unknown' })
    expect(of({ type: 'page', parentId: 'C', row })).toEqual({ kind: 'saved', row, seen: null })
  })
  test('the viewer sees what the server would show them', () => {
    for (const role of ['owner', 'member', 'guest', null] as const) for (const memberAccess of [0, 1, 3]) for (const isPublic of [true, false]) for (const personal of [0, 1, 3]) {
      const level = levelOf(personReader('W', 'me', role), { workspaceId: 'W', memberAccess, isPublic }, personal)
      const users = ['someone', ...(personal ? ['me'] : [])]
      expect(of({ move: { from: 'C' }, seen: { memberAccess, isPublic, users } }, { id: 'me', role: role ?? undefined })).toEqual({ kind: 'left', id: 'x', seen: level >= 1 })
    }
  })
})

test('counts: together with the rows, apart, and as the caller knows them', async () => {
  for (let k = 0; k < 9; k++) add({ text: k < 5 ? 'a' : 'b', number: k })
  const sorts: ViewSort[] = [{ property: 'number', direction: 'desc' }]
  const count = async (q: object) => { const { rows, total } = await queryRows(db, 'C', schema, { limit: 2, ...q }); return [rows.length, total] }
  expect(await count({ filters, sorts })).toEqual([2, 5])
  expect(await count({ filters, sorts, offset: 9 })).toEqual([0, 5])
  expect(await count({ filters })).toEqual([2, 5])
  expect(await count({ sorts })).toEqual([2, 9])
  expect(await count({ sorts, known: 7 })).toEqual([2, 7])
  expect(await count({ sorts, known: 7, offset: 8 })).toEqual([1, 9])
})

test('rereads wait for a pause, but not forever, and only when there is a doubt', async () => {
  let reads = 0
  const later = rereadLater(() => { reads++ }, 40, 150), sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
  later.changed(null)
  await sleep(80)
  expect(reads).toBe(0)
  for (let k = 0; k < 12; k++) { later.changed(k ? null : 'rows'); await sleep(20) }
  expect(reads).toBe(1)
  // Counts alone wait however long the changes go on.
  for (let k = 0; k < 12; k++) { later.changed('total'); await sleep(20) }
  expect(reads).toBe(1)
  await sleep(80)
  expect(reads).toBe(2)
  later.changed('rows')
  later.clear()
  await sleep(80)
  expect(reads).toBe(2)
})
