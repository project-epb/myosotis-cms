import { and, count, eq, inArray, isNull, type SQL } from 'drizzle-orm'
import { chunk, type DB } from '../db'
import * as t from '../db/schema'
import { HttpError, getCollectionSchema, loadPage, pageTitles } from './pages'
import type { Props } from '@/shared/model'
import { VIEW, accessWhere, permitted, type Reader } from './access'
import { applyView } from '@/shared/view'

export type { Row } from '@/shared/view'
import type { Row } from '@/shared/view'

const readable = (r: Reader | undefined): SQL[] => r ? [accessWhere(r, VIEW)] : []

/**
 * A collection's members (manual order) with their property values, limited to what `reader` may see when
 * given. With `page`, only that slice is read, members and values alike; use it whenever no filter or sort
 * has to see every row first.
 */
export async function collectionRows(db: DB, collectionId: string, opts: { reader?: Reader, page?: { limit: number, offset: number } } = {}): Promise<Row[]> {
  const memberWhere = and(eq(t.page.parentId, collectionId), isNull(t.page.deletedAt), ...readable(opts.reader))
  const q = db.select().from(t.page).where(memberWhere).orderBy(t.page.sortKey)
  const members = opts.page ? await q.limit(opts.page.limit).offset(opts.page.offset) : await q
  const valueCols = { pageId: t.propValue.pageId, propertyId: t.propValue.propertyId, valueJson: t.propValue.valueJson }
  const values = opts.page
    ? (await Promise.all(chunk(members.map(m => m.id), 1).map(ids => db.select(valueCols).from(t.propValue).where(inArray(t.propValue.pageId, ids))))).flat()
    : await db.select(valueCols).from(t.propValue).innerJoin(t.page, eq(t.page.id, t.propValue.pageId))
      .where(and(eq(t.page.parentId, collectionId), isNull(t.page.deletedAt)))
  const byPage = new Map<string, Props>()
  for (const v of values) {
    if (!byPage.has(v.pageId)) byPage.set(v.pageId, {})
    byPage.get(v.pageId)![v.propertyId] = JSON.parse(v.valueJson)
  }
  return members.map(m => ({
    id: m.id, title: m.title, slug: m.slug, isPublic: m.isPublic, createdAt: m.createdAt, updatedAt: m.updatedAt, coverFile: m.coverFile,
    props: byPage.get(m.id) ?? {},
  }))
}

/** How many members `collectionRows` would return without paging. Counts the parent index, reads no values. */
export async function countMembers(db: DB, collectionId: string, reader?: Reader) {
  const [{ n }] = await db.select({ n: count() }).from(t.page)
    .where(and(eq(t.page.parentId, collectionId), isNull(t.page.deletedAt), ...readable(reader)))
  return n
}

/** Everything a view embed or collection page needs in one round trip, limited to what the reader may see. */
export async function queryView(db: DB, reader: Reader, collectionId: string, viewId?: string, raw = false) {
  const col = await loadPage(db, collectionId)
  if (col.page.kind !== 'collection' || col.page.deletedAt) throw new HttpError(404, '集合不存在')
  const schema = col.slots.schema ?? { properties: [] }
  const views = col.slots.views ?? []
  const view = viewId ? views.find(v => v.id === viewId) : views[0]
  const all = await collectionRows(db, collectionId, { reader })
  const rows = raw ? all : applyView(all, schema, view)
  const relIds = schema.properties.filter(p => p.type === 'relation').flatMap(p => rows.flatMap(r => (r.props[p.id] as string[] | undefined) ?? []))
  const seen = await permitted(db, reader, relIds)
  const titles = Object.fromEntries(Object.entries(await pageTitles(db, relIds)).filter(([id]) => seen.has(id)))
  return { collection: { id: col.page.id, title: col.page.title }, schema, views, view, rows, titles }
}

/** view ids are unique across collections; find which (live) collection owns one. */
export async function findViewCollection(db: DB, viewId: string): Promise<string | null> {
  const [row] = await db.select({ id: t.viewOwner.collectionId }).from(t.viewOwner)
    .innerJoin(t.page, eq(t.page.id, t.viewOwner.collectionId))
    .where(and(eq(t.viewOwner.viewId, viewId), isNull(t.page.deletedAt)))
  return row?.id ?? null
}

export { getCollectionSchema }
