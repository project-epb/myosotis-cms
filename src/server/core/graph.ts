import { and, eq, isNull, sql } from 'drizzle-orm'
import type { DB } from '../db'
import * as t from '../db/schema'
import { decodeSlot, type CollectionSchema } from '@/shared/model'
import { relationNames, type GraphEdge, type GraphNode, type PageGraph } from '@/shared/graph'
import { VIEW, accessWhere, type Reader } from './access'
import { HttpError } from './pages'

/** More than this cannot be read as a picture, and every node costs rows. The centre counts. */
const MAX_NODES = 150

/** The rows of `ids`, bound as one parameter: D1 allows 100 per statement. */
const among = (ids: Iterable<string>) => sql`(select value from json_each(${JSON.stringify([...ids])}))`

const nodeRow = {
  id: t.page.id, parentId: t.page.parentId, title: t.page.title, kind: t.page.kind, icon: t.page.icon, bodyLen: t.page.bodyLen, contentModel: t.page.contentModel,
}

/**
 * The pages within `depth` links of `pageId` and every link between them, as the reader may see it. The walk
 * goes on from visible pages only, and `truncated` counts visible pages only, so nothing tells that a page is hidden.
 */
export async function pageGraph(db: DB, r: Reader, pageId: string, depth: number): Promise<PageGraph> {
  const visible = and(isNull(t.page.deletedAt), accessWhere(r, VIEW, 'page', true))
  const [centre] = await db.select(nodeRow).from(t.page).where(and(eq(t.page.id, pageId), visible))
  if (!centre) throw new HttpError(404, '页面不存在')
  const rows = new Map([[pageId, { ...centre, depth: 0 }]])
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
  return { nodes, edges, truncated }
}
