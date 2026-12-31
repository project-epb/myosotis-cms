import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import type { DB } from '../src/server/db'
import { personReader, type Reader } from '../src/server/core/access'
import { createPage, deletePage, loadPage, movePage, savePage, type MoveTo } from '../src/server/core/pages'
import { restorePage } from '../src/server/core/trash'
import { findViewCollection, queryView, queryViews, type ViewRequest } from '../src/server/core/collections'
import { pageCards } from '../src/server/core/page-text'
import { treeEntries, treeList, type TreeListRequest } from '../src/server/core/tree'
import { withLive } from '../src/server/live/notify'
import type { LiveMessage } from '../src/client/live'
import type { WorkspaceInfo } from '../src/client/store'
import { SYS, type CollectionSchema, type MemberRole, type Props, type ViewDef } from '../src/shared/model'
import { stubGlobals } from './globals'

// What a tab holds (the sidebar's lists, embedded views, page cards), kept up by messages alone, against what the server
// would answer. The server code is the real one, on an in-memory database; its messages go straight to the client.

// The store is made for a browser: what it pulls in listens on the window from the start.
const kept = new Map<string, string>()
stubGlobals({
  window: globalThis, addEventListener: () => {}, document: { addEventListener: () => {}, documentElement: { style: { setProperty: () => {}, removeProperty: () => {} } } },
  localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) },
  // Every test sets its own.
  fetch: globalThis.fetch,
})
const store = await import('../src/client/store'), { hear, onLive } = await import('../src/client/live')
onLive(store.applyLive)
const views = await import('../src/client/viewCache'), { readCard } = await import('../src/client/pageCards'), { applyMe } = await import('../src/client/me')

let sqlite: Database, db: DB, reader: Reader, day = Date.UTC(2030, 0)
/** Messages sent and not delivered yet; what the client asked for since it was last cleared. */
let outbox: LiveMessage[] = [], asked: string[] = [], made = 0
const ME = 'ME', OTHER = 'OTHER'

const json = (x: unknown) => new Response(JSON.stringify(x))
async function answer(path: string, body: { lists: TreeListRequest[], ids: string[], views: ViewRequest[] }) {
  if (path.endsWith('/views')) return { views: await queryViews(db, ME, body.views) }
  if (path.includes('/views/')) {
    const { pathname, searchParams: q } = new URL(path, 'http://x')
    return queryView(db, reader, (await findViewCollection(db, 'plain'))!, { viewId: pathname.split('/').at(-1), offset: +q.get('offset')!, limit: +q.get('limit')!, known: { total: +q.get('total')!, all: +q.get('all')! } })
  }
  if (path.endsWith('/cards')) return pageCards(db, reader, body.ids)
  if (path.endsWith('/tree')) return { lists: await Promise.all(body.lists.map(l => treeList(db, reader, l))) }
  if (path.endsWith('/pages')) return treeEntries(db, reader, body.ids)
  throw new Error(path)
}

beforeEach(() => {
  jest.useFakeTimers()
  // The store outlives a test: time must not go back.
  jest.setSystemTime(day += 86_400_000)
  sqlite = new Database(':memory:')
  for (const f of readdirSync('migrations').filter(f => f.endsWith('.sql')).sort()) sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db = drizzle(sqlite) as unknown as DB
  const raw = db as unknown as { batch: unknown }
  raw.batch = async (qs: PromiseLike<unknown>[]) => { const out = []; for (const q of qs) out.push(await q); return out }
  sqlite.exec(`insert into workspace (id, name, created_at) values ('W', 'w', 0), ('X', 'x', 0)`)
  outbox = []; asked = []; made = 0
  Object.assign(globalThis, { fetch: async (path: string, init: { body?: string }) => { asked.push(`${path.split('/').at(-1)} ${init.body}`); return json(await answer(path, JSON.parse(init.body ?? '{}'))) } })
})
afterEach(() => { jest.useRealTimers() })

const hub = { idFromName: () => 'hub', get: () => ({ fetch: async (_: string, init: { body: string }) => { outbox.push(JSON.parse(init.body)); return new Response() } }) }
const live = <T>(fn: () => Promise<T>) => withLive({ hub: hub as never, rooms: undefined as never, waitUntil: () => {} }, fn)
const deliver = () => { for (const m of outbox.splice(0)) hear(m) }

const add = (parentId: string | null, title = '', o: { by?: string, props?: Props, kind?: 'collection' } = {}) => {
  // New pages sort by the time they were made.
  jest.setSystemTime(Date.now() + 1)
  return live(() => createPage(db, { id: `p${++made}`.padEnd(26, '_'), userId: o.by ?? ME, workspaceId: 'W', parentId, kind: o.kind ?? 'page', title, props: o.props }))
}
const move = (id: string, to: MoveTo) => live(() => movePage(db, id, to, { userId: ME }))
const remove = (id: string) => live(() => deletePage(db, id, { userId: ME }))
const restore = (id: string) => live(() => restorePage(db, id, { userId: ME }))
async function save(id: string, props: Props) {
  const p = await loadPage(db, id)
  await live(() => savePage(db, id, { userId: ME, base: p.shas, slots: { props: { ...p.slots.props, ...props } } }))
}

/** Opens the admin as `role`, with the lists of `open` loaded a while ago. */
async function start(role: MemberRole, open: string[]) {
  outbox = []
  reader = personReader('W', ME, role)
  sqlite.query('delete from workspace_member').run()
  sqlite.query(`insert into workspace_member (workspace_id, user_id, role, created_at) values ('W', ?, ?, 0), ('X', ?, ?, 0)`).run(ME, role, ME, role)
  const workspaces = ['W', 'X'].map(id => ({ id, name: id, icon: null, alias: null, role, font: 'sans', mentionIcons: false, cssPageId: null })) as unknown as WorkspaceInfo[]
  localStorage.setItem('workspace', 'W')
  // Leaves what the test before had open.
  store.applyBoot({ workspaces, current: 'W', me: { id: ME }, nodes: [], css: null, tree: { parent: null, nodes: [], next: null } }, false, Date.now())
  await store.switchWorkspace('X')
  await store.switchWorkspace('W')
  await store.loadTree(open)
  loaded = [null, ...open]
  await wait(20_000)
  asked = []
}
let loaded: (string | null)[] = []
/** Lets time pass, and what is asked for meanwhile arrive. */
async function wait(ms: number) {
  for (let t = 0; t < ms; t += 1000) { jest.advanceTimersByTime(1000); for (let k = 0; k < 40; k++) await Promise.resolve() }
}

/** What is asked for in one moment goes out together, on a timer. */
async function ticked<T>(p: Promise<T>) {
  let done = false
  p.finally(() => { done = true }).catch(() => {})
  while (!done) await wait(1000)
  return p
}

/** Every list held shows what a read of it would. */
async function expectAsRead() {
  for (const parent of loaded) {
    // The row of a page that was gone is a new one, and loads its list again when it shows.
    if (!store.childrenOf(parent) && parent && (await treeEntries(db, reader, [parent])).length) await store.loadTree([parent])
    const held = store.childrenOf(parent)
    if (!held) continue
    const read = await treeList(db, reader, { parent, limit: Math.max(held.limit, held.ids.length) })
    // The next page starts at the cursor: moves and new pages may leave it past the last row shown, never before it.
    expect({ parent, nodes: held.nodes, more: !!held.next }).toEqual({ parent, nodes: read.nodes, more: !!read.next })
    if (held.next) expect(held.next >= held.nodes.at(-1)!.sortKey).toBe(true)
  }
}

test('what is new, renamed, moved, deleted and restored follows without a request', async () => {
  const [a, b, c] = [await add(null, 'a'), await add(null, 'b'), await add(null, 'c')]
  const [a1, a2] = [await add(a, 'a1'), await add(a, 'a2')], deep = await add(a1, 'deep')
  await start('owner', [a, b, a1])
  const then = async (what: string) => { deliver(); await expectAsRead(); expect({ what, asked }).toEqual({ what, asked: [] }) }
  const n = await add(b, 'n'); await then('new, in a page without children')
  await add(c, 'x'); await then('new, in a page that is not open')
  await add(null, 'top'); await then('new, at the top')
  await save(a2, { [SYS.title]: 'A2', [SYS.icon]: '🐱' }); await then('renamed')
  await move(b, { parentId: null, prevId: null, nextId: a }); await then('reordered')
  await move(a1, { parentId: b, prevId: n }); await then('moved with a page below')
  await move(a2, { parentId: c }); await then('moved to a page that is not open')
  await move(a2, { parentId: a }); await then('moved from there')
  await remove(a1); await then('deleted with a page below')
  expect([store.nodeOf(deep), store.childrenOf(a1)]).toEqual([null, null])
  await remove(n); await then('deleted')
  await restore(n); await then('restored')
  await move(b, { parentId: null, workspaceId: 'X' }); await then('moved to another workspace')
  await move(b, { parentId: null, workspaceId: 'W' }); deliver(); await expectAsRead()
  asked = []
  await restore(a1); deliver(); await wait(1000)
  // Only what was gone and may be back.
  expect(asked.map(x => x.split(' ')[0])).toEqual(['pages'])
  await expectAsRead()
  expect(store.nodeOf(a1)?.children).toBe(1)
})

test('a change heard of twice, or made here first, counts once', async () => {
  const [a, b] = [await add(null, 'a'), await add(null, 'b')], [a1] = [await add(a, 'a1'), await add(a, 'a2')]
  await start('owner', [a, b])
  const twice = async () => { const again = [...outbox]; deliver(); outbox = again; deliver(); await expectAsRead(); expect(asked).toEqual([]) }
  const n = await add(a, 'n'); await twice()
  const { sortKey } = await move(a1, { parentId: b })
  store.setLocalPosition(a1, b, sortKey)
  await twice()
  await remove(a1)
  store.deletedHere(a1, b, 0)
  await twice()
  await remove(n); const removed = outbox.splice(0)
  await restore(n); outbox.unshift(...removed); await twice()
})

test('a new page is not in the first page of a long list, a deleted one makes room', async () => {
  const col = await add(null, 'col', { kind: 'collection' }), many = await add(null, 'many')
  const members = [], pages = []
  for (let k = 0; k < 52; k++) members.push(await add(col, `m${k}`))
  for (let k = 0; k < 102; k++) pages.push(await add(many, `p${k}`))
  await start('owner', [col, many])
  await add(col, 'last'); await add(many, 'last'); deliver(); await expectAsRead()
  await move(pages[50], { parentId: many, prevId: pages[100], nextId: pages[101] }); await move(pages[101], { parentId: many, prevId: null, nextId: pages[0] })
  expect(asked).toEqual([])
  // A reordered page that was not loaded: only it is read. The page that left the first hundred makes room.
  deliver(); await wait(20_000); await expectAsRead()
  asked = []
  // The sidebar has no more of a collection than its first fifty.
  await add(null, 'x'); const x = store.childrenOf(col)!.ids[0]
  await move(members[51], { parentId: col, prevId: null, nextId: x }); deliver(); await wait(20_000)
  expect(store.childrenOf(col)!.ids.length).toBe(50)
  await expectAsRead()
  asked = []
  await remove(members[3]); deliver(); await wait(20_000); await expectAsRead()
  expect(asked).toEqual([`tree ${JSON.stringify({ lists: [{ parent: col, after: null, limit: 50 }] })}`])
})

describe('who may see it', () => {
  test('a page the reader may not see is counted, not listed', async () => {
    const open = await add(null, 'open', { by: OTHER, props: { [SYS.access]: 'edit' } })
    await add(open, 'one', { by: OTHER })
    await start('member', [open])
    const hidden = await add(open, 'hidden', { by: OTHER, props: { [SYS.access]: 'none' } }); await add(null, 'private', { by: OTHER }); await add(null, 'web', { by: OTHER, props: { [SYS.public]: true } })
    deliver(); await expectAsRead()
    expect(store.childrenOf(open)!.nodes.map(n => [n.title, n.access])).toEqual([['one', 2]])
    expect(asked).toEqual([])
    // Let in, and out again: it has no pages below, so nothing else changed.
    await save(hidden, { [SYS.access]: 'view' }); deliver(); await wait(20_000); await expectAsRead()
    expect(store.childrenOf(open)!.ids).toContain(hidden)
    asked = []
    await save(hidden, { [SYS.access]: 'none' }); deliver(); await expectAsRead()
    expect(store.childrenOf(open)!.ids).not.toContain(hidden)
    // Edits of a page that cannot be seen ask at most once.
    for (const title of ['x', 'y', 'z']) { await save(hidden, { [SYS.title]: title }); deliver(); await wait(20_000) }
    expect(asked).toEqual([])
  })
  test('a page moved to where the reader may not follow is gone from everything', async () => {
    const open = await add(null, 'open', { by: OTHER, props: { [SYS.access]: 'edit' } }), hidden = await add(null, 'hidden', { by: OTHER })
    const x = await add(open, 'x', { by: OTHER })
    await start('member', [open])
    await move(x, { parentId: hidden }); deliver(); await expectAsRead()
    expect([store.nodeOf(x), store.childrenOf(open)!.ids, asked]).toEqual([null, [], []])
  })
  test('a message that does not say has only that page read', async () => {
    const a = await add(null, 'a')
    await start('owner', [a])
    const id = await add(a, 'n')
    for (const m of outbox) delete m.seen!.levels
    deliver()
    expect(store.childrenOf(a)!.ids).toEqual([])
    await wait(1000); await expectAsRead()
    expect(asked).toEqual([`pages ${JSON.stringify({ ids: [id] })}`])
  })
})

test('messages of an older deployment, access changes and reconnects reread everything, once for many', async () => {
  const [a, b] = [await add(null, 'a'), await add(null, 'b')], a1 = await add(a, 'a1')
  await add(a1, 'deep')
  await start('owner', [a, b, a1])
  await move(a1, { parentId: b })
  for (const m of outbox) { delete m.node; delete m.below; delete m.cascaded }
  deliver(); await wait(1000); await expectAsRead()
  expect(asked.length).toBe(1)
  await wait(20_000); asked = []
  await save(b, { [SYS.access]: 'view' }); deliver(); await wait(1000); await expectAsRead()
  expect(asked.length).toBe(1)
  await wait(20_000); asked = []
  for (let k = 0; k < 30; k++) { hear({ type: 'reconnect' }); await wait(1000) }
  await wait(5000)
  expect(asked.length).toBe(2)
})

test('an answer from before a change does not undo it', async () => {
  const [a, b] = [await add(null, 'a'), await add(null, 'b')], a1 = await add(a, 'a1')
  await start('owner', [a, b])
  const real = globalThis.fetch
  let let_go = () => {}
  const held = new Promise<void>(r => { let_go = r })
  Object.assign(globalThis, { fetch: async (...args: Parameters<typeof fetch>) => { const res = await real(...args); await held; return res } })
  const reread = store.refreshTree()
  await wait(1000)
  await move(a1, { parentId: b }); await add(a, 'n'); await save(b, { [SYS.title]: 'B' }); deliver()
  let_go(); await reread
  Object.assign(globalThis, { fetch: real })
  await wait(20_000); await expectAsRead()
})

test('a list asked for while its page is in the trash is not kept for when it is back', async () => {
  const a = await add(null, 'a'); await add(a, 'a1')
  await start('owner', [])
  loaded.push(a)
  await remove(a); deliver(); await wait(1000)
  // The sidebar remembers which pages were open.
  await store.loadTree([a])
  await restore(a); deliver(); await wait(20_000)
  expect(store.nodeOf(a)?.children).toBe(1)
  await expectAsRead()
})

describe('embedded views', () => {
  const schema: CollectionSchema = { properties: [{ id: 'num', name: 'n', type: 'number' }] }
  const def = (id: string, more: Partial<ViewDef>) => ({ id, name: id, type: 'table', columns: ['num'], filters: [], sorts: [], ...more }) as ViewDef
  const DEFS = [def('plain', {}), def('sorted', { sorts: [{ property: 'num', direction: 'desc' }] }), def('some', { filters: [{ property: 'num', op: 'gt', value: 5 }] }), def('board', { type: 'board' })]
  const VIEWS = DEFS.map(d => d.id)
  let col = '', away: (() => void)[] = []
  afterEach(() => { away.forEach(f => f()); away = [] })
  /** A collection of `n`, its views read a while ago and on screen. */
  async function open(role: MemberRole, n: number) {
    col = `p${++made}`.padEnd(26, '_')
    await createPage(db, { id: col, userId: OTHER, workspaceId: 'W', parentId: null, kind: 'collection', title: 'col', schema, props: { [SYS.access]: 'edit' } })
    const p = await loadPage(db, col)
    await savePage(db, col, { userId: OTHER, base: p.shas, slots: { views: DEFS } })
    const members = []
    for (let k = 0; k < n; k++) members.push(await add(col, `m${k}`, { by: OTHER, props: { num: k } }))
    await start(role, [])
    applyMe({ id: ME, name: '', email: '', instanceOwner: false })
    await ticked(Promise.all(VIEWS.map(views.fetchView)))
    away = VIEWS.map(id => views.watchView(id, again => { if (again) views.fetchView(id).catch(() => {}) }))
    await wait(20_000)
    asked = []
    return members
  }
  async function expectViews() {
    const limit = (id: string) => Math.max(50, views.cachedView(id)!.rows.length)
    const read = await queryViews(db, ME, VIEWS.map(id => ({ id, limit: limit(id) })))
    for (const { id, data } of read) {
      const held = views.cachedView(id)!
      expect({ id, rows: held.rows.map(r => [r.id, r.title, r.props]), total: held.total, all: held.all }).toEqual({ id, rows: data!.rows.slice(0, held.rows.length).map(r => [r.id, r.title, r.props]), total: data!.total, all: data!.all })
    }
  }
  test('changes to the members show, those elsewhere do nothing, without a request', async () => {
    const m = await open('member', 8), elsewhere = await add(null, 'x', { by: OTHER, props: { [SYS.access]: 'full' } })
    const then = async () => { deliver(); await wait(1000); await expectViews(); expect(asked).toEqual([]) }
    await add(col, 'new', { by: OTHER, props: { num: 7 } }); await then()
    await remove(m[2]); await then()
    await restore(m[2]); await then()
    await move(m[7], { parentId: col, prevId: null, nextId: m[0] }); await then()
    await move(m[6], { parentId: elsewhere }); await then()
    await save(elsewhere, { [SYS.title]: 'y' }); await remove(await add(elsewhere)); await then()
    // The last member to show with a filter: what cannot be seen is not put in.
    await add(col, 'hidden', { by: OTHER, props: { num: 9, [SYS.access]: 'none' } }); await then()
    await save(m[3], { [SYS.access]: 'none' }); deliver(); await wait(20_000); await expectViews()
    // With a filter it is not known whether a member that is not shown was counted.
    expect(asked).toEqual([`views ${JSON.stringify({ views: [{ id: 'some', limit: 50 }] })}`])
  })
  test('a row edited in place stays; what a message leaves open is read once', async () => {
    const m = await open('owner', 60)
    await save(m[59], { num: 0 }); deliver()
    expect(views.cachedView('sorted')!.rows[0].id).toBe(m[59])
    expect(asked).toEqual([])
    for (const id of m.slice(0, 5)) { await save(id, { num: 100 }); deliver(); await wait(1000) }
    await wait(20_000)
    // Only the filtered view, where they may or may not have been before.
    expect(asked).toEqual([`views ${JSON.stringify({ views: [{ id: 'some', limit: 50 }] })}`])
  })
  test('more rows are read from where they are now', async () => {
    const m = await open('owner', 120)
    await remove(m[3]); await add(col, 'late'); deliver()
    await ticked(views.moreOfView('plain')); await wait(20_000); await expectViews()
    expect(views.cachedView('plain')!.rows.length).toBe(99)
    // Not heard of yet: the rows after the last one start earlier, and it is not among them.
    await remove(views.cachedView('plain')!.rows.at(-1)!.id); await remove(m[4])
    await ticked(views.moreOfView('plain')); deliver(); await wait(20_000); await expectViews()
    expect(views.cachedView('plain')!.rows.length).toBe(99)
  })
  test('the collection itself, or something above it, changes', async () => {
    const m = await open('member', 5), stale = async (what: () => Promise<unknown>) => {
      asked = []
      await what(); deliver(); await wait(20_000)
      expect(asked.filter(a => a.startsWith('views'))).toHaveLength(1)
    }
    const above = await add(null, 'above', { by: OTHER, props: { [SYS.access]: 'full' } })
    // Its own setting goes before what it would inherit there.
    const inner = await add(null, 'inner', { by: OTHER })
    await move(col, { parentId: inner }); deliver(); await wait(20_000); await expectViews()
    expect(asked).toEqual([])
    await stale(() => move(inner, { parentId: above }))
    await stale(() => save(above, { [SYS.access]: 'view' }))
    await stale(async () => { const p = await loadPage(db, col); await live(() => savePage(db, col, { userId: OTHER, base: p.shas, slots: { views: DEFS.map(d => ({ ...d, sorts: [{ property: 'num', direction: 'asc' }] })) } })) })
    await expectViews()
    await stale(async () => { hear({ type: 'reconnect' }) })
    await save(m[0], { num: 3 }); deliver()
    asked = []
    await remove(above); deliver(); await wait(20_000)
    expect(views.cachedView('plain')).toBeNull()
  })
})

test('a page card is read again only when the page, or one its text names, changed', async () => {
  const write = async (id: string, main: string) => { const p = await loadPage(db, id); await live(() => savePage(db, id, { userId: OTHER, base: p.shas, direct: true, slots: { main } })) }
  const open = { by: OTHER, props: { [SYS.access]: 'full' } as Props }
  const named = await add(null, 'named', open), hidden = await add(null, 'hidden', { by: OTHER }), other = await add(null, 'other', open)
  const a = await add(null, 'a', open), b = await add(null, 'b', open)
  await write(a, `See :page{#${named}}.`); await write(b, `See :page{#${hidden}}.`)
  await start('member', [])
  /** Which of the two are read when asked for after `what`, and what they say then. */
  const after = async (what: () => Promise<unknown>) => {
    await what(); deliver(); await wait(1000)
    asked = []
    const texts = (await ticked(Promise.all([readCard(a), readCard(b)]))).map(c => c?.text)
    const read = [a, b].filter(id => asked.some(x => x.includes(id))).map(id => id === a ? 'a' : 'b').join('')
    expect(texts).toEqual((await pageCards(db, reader, [a, b]).then(c => [c[a]?.text, c[b]?.text])))
    return read
  }
  await after(async () => {})
  expect(await after(async () => {})).toBe('')
  expect(await after(() => save(other, { [SYS.title]: 'renamed' }))).toBe('')
  expect(await after(() => move(other, { parentId: null, prevId: null, nextId: named }))).toBe('')
  expect(await after(() => save(named, { [SYS.title]: 'renamed' }))).toBe('a')
  expect(await after(() => write(b, `Now :page{#${hidden}}.`))).toBe('b')
  expect(await after(() => save(hidden, { [SYS.access]: 'view' }))).toBe('b')
  expect(await after(() => remove(named))).toBe('a')
  expect(await after(() => restore(named))).toBe('a')
  expect(await after(async () => { hear({ type: 'reconnect' }) })).toBe('ab')
})

describe('any changes in any order', () => {
  // The same runs every time: a failure can be looked into.
  let seed = 1
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
  const int = (n: number) => Math.floor(random() * n), pick = <T>(xs: T[]) => xs[int(xs.length)]
  const ACCESS = [undefined, undefined, 'none', 'view', 'edit', 'full']
  for (const role of ['owner', 'member', 'guest'] as const) for (const run of [0, 1, 2, 3, 116, 118, 141]) test(`${role} ${run}`, async () => {
    seed = run * 7919 + role.length
    const rows = (sql: string) => (sqlite.query(sql).all() as { id: string }[]).map(r => r.id)
    const alive = () => rows(`select id from page where deleted_at is null and workspace_id = 'W' order by id`)
    const one = () => add(random() < 0.25 ? null : pick([null, ...alive()]), `t${int(99)}`, { by: pick([ME, OTHER]), props: { [SYS.access]: pick(ACCESS), ...(random() < 0.2 ? { [SYS.public]: random() < 0.5 } : {}) } })
    for (let k = 0; k < 25; k++) await one()
    await start(role, alive().filter(() => random() < 0.6))
    for (let k = 0; k < 40; k++) {
      const roll = random(), id = pick(alive())
      if (roll < 0.3 || !id) await one()
      else if (roll < 0.4) await save(id, { [SYS.title]: `r${k}` })
      else if (roll < 0.5) await save(id, { [SYS.access]: pick(ACCESS) })
      else if (roll < 0.75) {
        const parentId = pick([null, ...alive()]), siblings = rows(`select id from page where deleted_at is null and workspace_id = 'W' and parent_id is ${parentId ? `'${parentId}'` : 'null'} order by sort_key`).filter(x => x !== id), at = int(siblings.length + 1)
        await move(id, { parentId, prevId: siblings[at - 1], nextId: siblings[at] }).catch(e => { expect(String(e)).toContain('子页面') })
      } else if (roll < 0.9) await remove(id)
      else {
        const gone = rows(`select p.id from page p left join page q on q.id = p.parent_id where p.deleted_at is not null and (q.id is null or q.deleted_at is not p.deleted_at) order by p.id`)
        if (gone.length) await restore(pick(gone))
      }
      if (random() < 0.7) deliver()
      if (random() < 0.3) { deliver(); await wait(20_000); await expectAsRead() }
    }
    deliver(); await wait(20_000); await expectAsRead()
  })
})
