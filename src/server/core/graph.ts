import { and, eq, isNull, sql, type SQL } from 'drizzle-orm'
import type { DB } from '../db'
import * as t from '../db/schema'
import { decodeSlot, type CollectionSchema } from '@/shared/model'
import { UNLINKED_MAX, relationNames, type GraphEdge, type GraphNode, type GraphPage, type PageGraph } from '@/shared/graph'
import { VIEW, accessWhere, type Reader } from './access'
import { HttpError } from './pages'

/** More than this cannot be read as a picture, and every node costs rows. The centre counts. */
const MAX_NODES = 150
/** Of these, what members of a collection leave to the pages outside it, when there are that many. */
const OUTSIDE_ROOM = 50

/** The rows of `ids`, bound as one parameter: D1 allows 100 per statement. */
const among = (ids: Iterable<string>) => sql`(select value from json_each(${JSON.stringify([...ids])}))`

const nodeRow = {
  id: t.page.id, parentId: t.page.parentId, title: t.page.title, kind: t.page.kind, icon: t.page.icon, bodyLen: t.page.bodyLen, contentModel: t.page.contentModel,
}

type Row = GraphPage & { parentId: string | null, depth: number }

/**
 * The pages within `depth` links of `pageId` and every link between them, as the reader may see it. The walk
 * goes on from visible pages only, and `truncated` counts visible pages only, so nothing tells that a page is hidden.
 * A collection has the graph of its members instead, which `outer` and `by` are for.
 */
export async function pageGraph(db: DB, r: Reader, pageId: string, { depth, outer = false, by }: { depth: number, outer?: boolean, by?: string }): Promise<PageGraph> {
  const visible = and(isNull(t.page.deletedAt), accessWhere(r, VIEW, 'page', true))
  const [centre] = await db.select(nodeRow).from(t.page).where(and(eq(t.page.id, pageId), visible))
  if (!centre) throw new HttpError(404, '页面不存在')
  if (centre.kind === 'collection') return collectionGraph(db, r, centre, outer, by)
  const rows = new Map<string, Row>([[pageId, { ...centre, depth: 0 }]])
  let truncated = false
  let edge = [pageId]
  for (let d = 1; d <= depth && edge.length && !truncated; d++) {
    const from = among(edge)
    const left = MAX_NODES - rows.size
    const found = await db.select(nodeRow).from(t.page).where(and(sql`"page"."id" in (
      select to_page from page_link where from_page in ${from} union select from_page from page_link where to_page in ${from}
      union select to_page from relation where from_page in ${from} union select from_page from relation where to_page in ${from}
    ) and "page"."id" not in ${among(rows.keys())}`, visible)).limit(left + 1)
    truncated = found.length > left
    edge = found.slice(0, left).map(p => p.id)
    for (const p of found.slice(0, left)) rows.set(p.id, { ...p, depth: d })
  }
  return { ...await connect(db, visible, rows), truncated }
}

/** What to draw of a collection (spec: 2026-12-28-collection-graph, 6). `next` has the pages each page is linked to. */
export function choose(members: string[], next: ReadonlyMap<string, ReadonlySet<string>>, max: number, outsideRoom: number): Set<string> {
  const inside = new Set(members), drawn = new Set<string>()
  const most = (ids: Iterable<string>, lines: (id: string) => number) => [...ids].map(id => ({ id, n: lines(id) })).filter(x => x.n).sort((a, b) => b.n - a.n).map(x => x.id)
  const size = (id: string) => next.get(id)?.size ?? 0
  const linked = most(members, size)
  const outside = [...next.keys()].filter(id => !inside.has(id))
  const addMembers = (limit: number) => {
    for (const id of linked) {
      if (drawn.size >= limit) return
      if (drawn.has(id)) continue
      const mates = [...next.get(id)!]
      if (!mates.some(m => drawn.has(m))) {
        // A page alone would look as if it had no relations, so the first of its own comes along.
        if (drawn.size + 2 > limit) continue
        drawn.add(mates.reduce((a, b) => size(b) > size(a) ? b : a))
      }
      drawn.add(id)
    }
  }
  addMembers(max - Math.min(outside.length, outsideRoom))
  const lines = (id: string) => [...next.get(id)!].filter(m => drawn.has(m)).length
  for (const id of most(outside.filter(id => !drawn.has(id)), lines).slice(0, max - drawn.size)) drawn.add(id)
  addMembers(max)
  return drawn
}

/**
 * The members of a collection and the links between them, with `outer` also the pages they are linked to outside it.
 * With `by`, a relation property pointing at the collection itself, only its links count.
 */
async function collectionGraph(db: DB, r: Reader, { id, title }: { id: string, title: string }, outer: boolean, asked?: string): Promise<PageGraph> {
  const [members, [slot]] = await db.batch([
    db.select(nodeRow).from(t.page).where(and(eq(t.page.parentId, id), isNull(t.page.deletedAt), accessWhere(r, VIEW, 'page', { childrenOf: id }))).orderBy(t.page.sortKey),
    db.select({ schema: t.content.body }).from(t.page)
      .innerJoin(t.slot, and(eq(t.slot.revId, t.page.latestRevId), eq(t.slot.role, 'schema')))
      .innerJoin(t.content, eq(t.content.sha1, t.slot.contentSha1))
      .where(eq(t.page.id, id)),
  ])
  const properties = (slot ? (decodeSlot('schema', slot.schema) as CollectionSchema).properties : [])
    .filter(p => p.type === 'relation' && p.target === id).map(p => ({ id: p.id, name: p.name }))
  const by = properties.find(p => p.id === asked)?.id ?? null
  const visible = and(isNull(t.page.deletedAt), accessWhere(r, VIEW, 'page', true))
  const inside = new Map(members.map(m => [m.id, m]))
  // The links with a member at `end`. The other end is sorted out here: with both in the condition SQLite may look up every
  // pair. Joined rather than `in`, which reads the list twice; the cross join keeps the list on the outside.
  const each = sql`json_each(${JSON.stringify([...inside.keys()])}) m`
  const links = (end: 'fromPage' | 'toPage') => db.select({ from: t.pageLink.fromPage, to: t.pageLink.toPage }).from(each).crossJoin(t.pageLink).where(sql`${t.pageLink[end]} = m.value`)
  const relations = (end: 'fromPage' | 'toPage') => db.select({ from: t.relation.fromPage, to: t.relation.toPage }).from(each).crossJoin(t.relation).where(and(sql`${t.relation[end]} = m.value`, by ? eq(t.relation.propertyId, by) : undefined))
  const out = by ? await relations('fromPage') : (await db.batch([links('fromPage'), relations('fromPage')])).flat()
  const next = new Map<string, Set<string>>()
  const join = (a: string, b: string) => { for (const [x, y] of [[a, b], [b, a]]) next.set(x, (next.get(x) ?? new Set()).add(y)) }
  for (const l of out) if (l.from !== l.to && inside.has(l.to)) join(l.from, l.to)

  // Without a line between members, it is worth knowing whether there are any to pages outside.
  const outsiders = new Map<string, typeof members[number]>()
  if (!by && members.length && (outer || !next.size)) {
    const across = [...out, ...(await db.batch([links('toPage'), relations('toPage')])).flat()].filter(l => inside.has(l.from) !== inside.has(l.to) && l.from !== id && l.to !== id)
    const ends = new Set(across.map(l => inside.has(l.from) ? l.to : l.from))
    if (ends.size) for (const p of await db.select(nodeRow).from(t.page).where(and(sql`${t.page.id} in ${among(ends)}`, visible)).limit(outer ? -1 : 1)) outsiders.set(p.id, p)
    if (outer) for (const l of across) if (outsiders.has(l.from) || outsiders.has(l.to)) join(l.from, l.to)
  }

  const drawn = choose([...inside.keys()], next, MAX_NODES, OUTSIDE_ROOM)
  const rows = new Map<string, Row>([
    ...members.filter(m => drawn.has(m.id)).map(m => [m.id, { ...m, depth: 1 }] as const),
    ...[...outsiders.values()].filter(p => drawn.has(p.id)).map(p => [p.id, { ...p, depth: 2 }] as const),
  ])
  const { nodes, edges } = rows.size ? await connect(db, visible, rows) : { nodes: [], edges: [] }
  const points = new Set(by ? out.map(l => `${l.from} ${l.to}`) : [])
  const unlinked = members.filter(m => !next.has(m.id))
  return {
    nodes, truncated: drawn.size < next.size,
    edges: edges.filter(e => inside.has(e.from) || inside.has(e.to)).map(e => {
      const above = [points.has(`${e.from} ${e.to}`) && 'to' as const, points.has(`${e.to} ${e.from}`) && 'from' as const].filter(x => x !== false)
      return above.length ? { ...e, above } : e
    }),
    collection: {
      title, properties, by, outside: outsiders.size > 0,
      unlinked: { total: unlinked.length, pages: unlinked.slice(0, UNLINKED_MAX).map(({ parentId, ...p }) => p) },
    },
  }
}

/** `rows` as nodes, with every link between them and what each calls the other. */
async function connect(db: DB, visible: SQL | undefined, rows: ReadonlyMap<string, Row>): Promise<{ nodes: GraphNode[], edges: GraphEdge[] }> {
  const all = among(rows.keys())
  const parents = among(new Set([...rows.values()].flatMap(p => p.parentId ?? [])))
  // The unary plus keeps the second list out of the index: as part of the key, each pair of pages would be a lookup of its own.
  const [links, relations, cols, seen, texts] = await db.batch([
    db.select().from(t.pageLink).where(sql`${t.pageLink.fromPage} in ${all} and +${t.pageLink.toPage} in ${all}`),
    db.select({ fromPage: t.relation.fromPage, toPage: t.relation.toPage, propertyId: t.relation.propertyId }).from(t.relation)
      .where(sql`${t.relation.fromPage} in ${all} and +${t.relation.toPage} in ${all}`),
    db.select({ id: t.page.id, schema: t.content.body }).from(t.page)
      .innerJoin(t.slot, and(eq(t.slot.revId, t.page.latestRevId), eq(t.slot.role, 'schema')))
      .innerJoin(t.content, eq(t.content.sha1, t.slot.contentSha1))
      .where(and(sql`${t.page.id} in ${parents}`, eq(t.page.kind, 'collection'))),
    db.select({ id: t.page.id, title: t.page.title }).from(t.page).where(and(sql`${t.page.id} in ${parents}`, eq(t.page.kind, 'collection'), visible)),
    db.select({ pageId: t.propValue.pageId, propertyId: t.propValue.propertyId, valueJson: t.propValue.valueJson }).from(t.propValue)
      .where(sql`${t.propValue.pageId} in ${all} and ${t.propValue.valueJson} like '%page%'`),
  ])

  // from → to → what `from` calls `to`.
  const calls = new Map<string, Map<string, Set<string>>>()
  for (const l of [...links, ...relations]) {
    if (l.fromPage === l.toPage) continue
    const out = calls.get(l.fromPage) ?? new Map<string, Set<string>>()
    calls.set(l.fromPage, out.set(l.toPage, new Set()))
  }
  const schemas = new Map(cols.map(c => [c.id, decodeSlot('schema', c.schema) as CollectionSchema]))
  const byPage = <T>(list: T[], id: (x: T) => string) => { const m = new Map<string, T[]>(); for (const x of list) m.set(id(x), [...(m.get(id(x)) ?? []), x]); return m }
  const relationsOf = byPage(relations, x => x.fromPage), textsOf = byPage(texts, x => x.pageId)
  for (const [from, out] of calls) {
    for (const def of schemas.get(rows.get(from)!.parentId ?? '')?.properties ?? []) {
      if (def.type === 'relation') for (const x of relationsOf.get(from) ?? []) { if (x.propertyId === def.id) out.get(x.toPage)?.add(def.name) }
      if (def.type !== 'text') continue
      const text: unknown = JSON.parse(textsOf.get(from)?.find(x => x.propertyId === def.id)?.valueJson ?? 'null')
      if (typeof text === 'string') for (const x of relationNames(text)) out.get(x.id)?.add(x.name ?? def.name)
    }
  }

  const edges: GraphEdge[] = []
  for (const [from, out] of calls) for (const [to, labels] of out) {
    const back = calls.get(to)?.get(from)
    if (!back || from < to) edges.push({ from, to, labels: [...labels], back: [...back ?? []] })
  }
  const collections = new Map(seen.map(c => [c.id, c]))
  const nodes: GraphNode[] = [...rows.values()].map(({ parentId, ...p }) => ({ ...p, collection: collections.get(parentId ?? '') ?? null }))
  return { nodes, edges }
}
