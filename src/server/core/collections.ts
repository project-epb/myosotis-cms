import { and, eq, inArray, isNull } from 'drizzle-orm'
import type { DB } from '../db'
import * as t from '../db/schema'
import { HttpError, getCollectionSchema, loadPage, pageTitles } from './pages'
import { VISIBILITY, atLeast, type Props, type Visibility } from '@/shared/model'
import { applyView } from '@/shared/view'

export type { Row } from '@/shared/view'
import type { Row } from '@/shared/view'

export async function collectionRows(db: DB, collectionId: string, opts: { publicOnly?: boolean, floor?: Visibility } = {}): Promise<Row[]> {
  const members = await db.select().from(t.page)
    .where(and(eq(t.page.parentId, collectionId), isNull(t.page.deletedAt), ...(opts.publicOnly ? [eq(t.page.visibility, 'public')] : opts.floor ? [inArray(t.page.visibility, VISIBILITY.filter(v => atLeast(v, opts.floor!)))] : [])))
    .orderBy(t.page.sortKey)
  const values = await db.select({ pageId: t.propValue.pageId, propertyId: t.propValue.propertyId, valueJson: t.propValue.valueJson })
    .from(t.propValue).innerJoin(t.page, eq(t.page.id, t.propValue.pageId))
    .where(and(eq(t.page.parentId, collectionId), isNull(t.page.deletedAt)))
  const byPage = new Map<string, Props>()
  for (const v of values) {
    if (!byPage.has(v.pageId)) byPage.set(v.pageId, {})
    byPage.get(v.pageId)![v.propertyId] = JSON.parse(v.valueJson)
  }
  return members.map(m => ({
    id: m.id, title: m.title, slug: m.slug, visibility: m.visibility, createdAt: m.createdAt, updatedAt: m.updatedAt, coverFile: m.coverFile,
    props: byPage.get(m.id) ?? {},
  }))
}

/** Everything a view embed or collection page needs in one round trip. */
export async function queryView(db: DB, collectionId: string, viewId?: string, raw = false) {
  const col = await loadPage(db, collectionId)
  if (col.page.kind !== 'collection' || col.page.deletedAt) throw new HttpError(404, '集合不存在')
  const schema = col.slots.schema ?? { properties: [] }
  const views = col.slots.views ?? []
  const view = viewId ? views.find(v => v.id === viewId) : views[0]
  const all = await collectionRows(db, collectionId)
  const rows = raw ? all : applyView(all, schema, view)
  const relIds = schema.properties.filter(p => p.type === 'relation').flatMap(p => rows.flatMap(r => (r.props[p.id] as string[] | undefined) ?? []))
  return { collection: { id: col.page.id, title: col.page.title }, schema, views, view, rows, titles: await pageTitles(db, relIds) }
}

/** view ids are unique across collections; find which collection owns one. */
export async function findViewCollection(db: DB, viewId: string): Promise<string | null> {
  const cols = await db.select({ id: t.page.id }).from(t.page).where(and(eq(t.page.kind, 'collection'), isNull(t.page.deletedAt)))
  for (const c of cols) {
    const loaded = await loadPage(db, c.id)
    if (loaded.slots.views?.some(v => v.id === viewId)) return c.id
  }
  return null
}

export { getCollectionSchema }
