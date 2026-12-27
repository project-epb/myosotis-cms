import { Database } from 'bun:sqlite'
import { beforeEach, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import type { DB } from '../src/server/db'
import { FULL, type Reader } from '../src/server/core/access'
import { choose, pageGraph } from '../src/server/core/graph'

let sqlite: Database, db: DB
const reader: Reader = { workspaceId: 'W', userId: 'U', role: 'member', cap: FULL, personal: true, publicOnly: false, scopePageId: null }
const page = (id: string, parent: string | null, { kind = 'page', access = 1, deleted = null as number | null } = {}) =>
  sqlite.query(`insert into page (id, parent_id, kind, workspace_id, title, sort_key, member_access, latest_rev_id, created_at, updated_at, deleted_at) values (?, ?, ?, 'W', ?, ?, ?, ?, 0, 0, ?)`).run(id, parent, kind, id, id, access, `r-${id}`, deleted)
const link = (from: string, to: string) => sqlite.query('insert into page_link (from_page, to_page) values (?, ?)').run(from, to)
const relate = (from: string, to: string, property = 'pre') => sqlite.query('insert into relation (from_page, property_id, to_page) values (?, ?, ?)').run(from, property, to)
const graph = async (o: { outer?: boolean, by?: string } = {}) => {
  const g = await pageGraph(db, reader, 'C', { depth: 2, ...o })
  return { g, nodes: g.nodes.map(n => n.id).sort().join(' '), lines: g.edges.map(e => [e.from, e.to].sort().join('-')).sort().join(' '), alone: g.collection!.unlinked.pages.map(p => p.id).join(' ') }
}

beforeEach(() => {
  sqlite = new Database(':memory:')
  for (const f of readdirSync('migrations').filter(f => f.endsWith('.sql')).sort()) sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'))
  // D1's batch: the same queries, one after another.
  db = Object.assign(drizzle(sqlite), { batch: async (list: PromiseLike<unknown>[]) => { const out = []; for (const q of list) out.push(await q); return out } }) as unknown as DB
  page('C', null, { kind: 'collection' })
  const properties = [{ id: 'pre', name: '前置', type: 'relation', target: 'C' }, { id: 'place', name: '地点', type: 'relation', target: 'P' }]
  sqlite.query(`insert into slot (rev_id, role, content_sha1) values ('r-C', 'schema', 's')`).run()
  sqlite.query(`insert into content (sha1, size, body, created_at) values ('s', 0, ?, 0)`).run(JSON.stringify({ properties }))
  for (const id of ['a', 'b', 'c', 'd']) page(id, 'C')
  page('P', null, { kind: 'collection' })
  page('x', 'P')
  page('y', 'P')
})

describe('the graph of a collection', () => {
  test('members and the lines between them; the collection is neither a page nor a line', async () => {
    link('a', 'b'); relate('b', 'c'); link('d', 'C'); link('C', 'a'); link('d', 'd'); link('a', 'x')
    const { g, nodes, lines, alone } = await graph()
    expect(nodes).toBe('a b c')
    expect(lines).toBe('a-b b-c')
    expect(g.edges.find(e => e.to === 'c')).toMatchObject({ from: 'b', labels: ['前置'], back: [] })
    expect(alone).toBe('d')
    expect(g.truncated).toBe(false)
  })
  test('one step outside: a line there counts, whichever way it points, and lines among outside pages are left out', async () => {
    link('a', 'x'); link('y', 'b'); link('x', 'y'); link('c', 'C')
    const { g, nodes, lines, alone } = await graph({ outer: true })
    expect(nodes).toBe('a b x y')
    expect(lines).toBe('a-x b-y')
    expect(alone).toBe('c d')
    expect(g.nodes.map(n => n.depth).sort()).toEqual([1, 1, 2, 2])
  })
  test('nothing tells of pages the reader may not see, nor of ones in the trash', async () => {
    page('hidden', 'C', { access: 0 }); page('gone', 'C', { deleted: 1 }); page('secret', 'P', { access: 0 })
    for (const id of ['hidden', 'gone', 'secret']) { link('a', id); link(id, 'b'); relate(id, 'b') }
    for (const o of [{}, { by: 'pre' }]) {
      const { g, nodes, alone } = await graph(o)
      expect(nodes).toBe('')
      expect(alone).toBe('a b c d')
      expect(g.collection).toMatchObject({ outside: false, unlinked: { total: 4 } })
      expect(g.truncated).toBe(false)
    }
    link('a', 'x')
    const { nodes, alone } = await graph({ outer: true })
    expect(nodes).toBe('a x')
    expect(alone).toBe('b c d')
  })
  test('without a line between members it tells whether there are any to pages outside', async () => {
    expect((await graph()).g.collection!.outside).toBe(false)
    link('x', 'a')
    expect((await graph()).g.collection!.outside).toBe(true)
  })
  test('by a property: only its lines decide who is there, and they say which end is above', async () => {
    relate('b', 'a'); relate('c', 'b'); relate('b', 'c'); link('c', 'a'); link('d', 'a')
    const { g, nodes, lines, alone } = await graph({ by: 'pre', outer: true })
    expect(nodes).toBe('a b c')
    expect(alone).toBe('d')
    expect(lines).toBe('a-b a-c b-c')
    const above = (one: string, other: string) => { const e = g.edges.find(e => [e.from, e.to].sort().join() === [one, other].sort().join())!; return e.above?.map(end => e[end]).sort() }
    expect(above('a', 'b')).toEqual(['a'])
    expect(above('b', 'c')).toEqual(['b', 'c'])
    expect(above('a', 'c')).toBeUndefined()
  })
  test('a property that does not point at the collection itself is as good as none', async () => {
    relate('a', 'x', 'place'); link('a', 'b')
    for (const by of ['place', 'no-such']) {
      const { g, nodes } = await graph({ by })
      expect(g.collection).toMatchObject({ by: null, properties: [{ id: 'pre', name: '前置' }] })
      expect(nodes).toBe('a b')
    }
  })
})

describe('more pages than can be drawn', () => {
  const next = (pairs: [string, string][]) => {
    const m = new Map<string, Set<string>>()
    for (const [a, b] of pairs) for (const [x, y] of [[a, b], [b, a]]) m.set(x, (m.get(x) ?? new Set()).add(y))
    return m
  }
  const lonely = (drawn: Set<string>, n: Map<string, Set<string>>) => [...drawn].filter(id => ![...n.get(id)!].some(x => drawn.has(x)))
  const seq = (n: number, p: string) => Array.from({ length: n }, (_, i) => p + i)

  test('the most linked first', () => {
    const n = next([['p0', 'p1'], ['p2', 'p3'], ...seq(10, 'm').map((m): [string, string] => ['hub', m])])
    const drawn = choose([...seq(4, 'p'), ...seq(10, 'm'), 'hub'], n, 3, 2)
    expect(drawn.size).toBe(3)
    expect(drawn.has('hub')).toBe(true)
  })
  test('no page is drawn without a line, however the pairs lie in the collection', () => {
    const n = next(seq(200, 'a').map((a, i): [string, string] => [a, `b${i}`]))
    const drawn = choose([...seq(200, 'a'), ...seq(200, 'b')], n, 150, 50)
    expect(drawn.size).toBe(150)
    expect(lonely(drawn, n)).toEqual([])
  })
  test('pages outside get their room, and members what is left of it', () => {
    const members = seq(200, 'm')
    const many = next(members.flatMap((m, i): [string, string][] => [[m, `x${i % 60}`], [m, `m${(i + 1) % 200}`]]))
    const drawn = choose(members, many, 150, 50)
    expect(drawn.size).toBe(150)
    expect([...drawn].filter(id => id[0] === 'x').length).toBeGreaterThanOrEqual(50)
    expect(lonely(drawn, many)).toEqual([])
    const few = next(members.map((m): [string, string] => [m, 'x0']))
    expect(choose(members, few, 150, 50).size).toBe(150)
  })
})
