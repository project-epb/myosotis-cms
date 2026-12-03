import { and, eq, inArray, isNull } from 'drizzle-orm'
import { chunk, type DB } from '../db'
import * as t from '../db/schema'
import { HttpError, getCollectionSchema, loadPage, savePage } from './pages'
import { EDIT, pageLevel, type Reader } from './access'
import { convertValue, convertedDef } from '@/shared/convert'
import { PROP_TYPE_LABEL, type PropertyDef, type PropType, type PropValue } from '@/shared/model'

// Changing a property's type: the definition is written once, then members' values are rewritten in batches
// (each request stays inside Worker limits), one revision per member whose value changes.

export const CONVERT_BATCH = 50

/** Members of the collection that hold a value for the property, from the derived prop_value rows. */
async function memberValues(db: DB, collectionId: string, propId: string) {
  const rows = await db.select({ pageId: t.propValue.pageId, valueJson: t.propValue.valueJson })
    .from(t.propValue).innerJoin(t.page, eq(t.page.id, t.propValue.pageId))
    .where(and(eq(t.page.parentId, collectionId), isNull(t.page.deletedAt), eq(t.propValue.propertyId, propId)))
  return rows.map(r => ({ id: r.pageId, value: JSON.parse(r.valueJson) as PropValue }))
}

/** Titles of relation targets, for relation → text. */
async function titlesFor(db: DB, from: PropertyDef, values: PropValue[]) {
  const titles = new Map<string, string>()
  if (from.type !== 'relation') return titles
  const ids = [...new Set(values.flatMap(v => Array.isArray(v) ? v : []))]
  for (const c of chunk(ids, 1)) {
    for (const r of await db.select({ id: t.page.id, title: t.page.title }).from(t.page).where(inArray(t.page.id, c))) titles.set(r.id, r.title)
  }
  return titles
}

const comment = (def: PropertyDef, to: PropType) => `属性「${def.name}」改为${PROP_TYPE_LABEL[to]}`

/**
 * With `preview`, how many members' values would change and how many of those would be cleared. Otherwise
 * writes the converted definition and returns the old one plus the members to convert (convertValues).
 */
export async function convertProperty(db: DB, userId: string, collectionId: string, propId: string, to: PropType, preview: boolean) {
  if (!(to in PROP_TYPE_LABEL)) throw new HttpError(400, '未知的属性类型')
  const schema = await getCollectionSchema(db, collectionId)
  const from = schema?.properties.find(p => p.id === propId)
  if (!schema || !from) throw new HttpError(404, '属性不存在')
  if (from.type === to) return preview ? { changed: 0, cleared: 0 } : { from, ids: [] }
  const members = await memberValues(db, collectionId, propId)
  const next = convertedDef(from, to, members.map(m => m.value))
  const titles = await titlesFor(db, from, members.map(m => m.value))
  let changed = 0, cleared = 0
  const ids: string[] = []
  for (const m of members) {
    const v = convertValue(m.value, from, next, titles)
    if (JSON.stringify(v) === JSON.stringify(m.value)) continue
    changed++
    if (v === null) cleared++
    ids.push(m.id)
  }
  if (preview) return { changed, cleared }
  const cur = await loadPage(db, collectionId)
  await savePage(db, collectionId, {
    userId, base: { schema: cur.shas.schema }, source: 'schema', comment: comment(from, to), forceNew: true,
    slots: { schema: { properties: schema.properties.map(p => p.id === propId ? next : p) } },
  })
  return { from, ids }
}

/** One batch of members: each value is converted from `from` (the definition before the change) to the current one. */
export async function convertValues(db: DB, r: Reader, userId: string, collectionId: string, propId: string, from: PropertyDef, ids: string[]) {
  if (ids.length > CONVERT_BATCH) throw new HttpError(400, `每批最多 ${CONVERT_BATCH} 个页面`)
  const to = (await getCollectionSchema(db, collectionId))?.properties.find(p => p.id === propId)
  if (!to) throw new HttpError(404, '属性不存在')
  let done = 0, skipped = 0
  for (const id of ids) {
    const page = await loadPage(db, id)
    if (page.page.parentId !== collectionId || page.page.deletedAt) { skipped++; continue }
    if (await pageLevel(db, r, id) < EDIT) { skipped++; continue }
    const props = { ...page.slots.props }
    const value = props[propId]
    const next = convertValue(value, from, to, await titlesFor(db, from, [value ?? null]))
    if (JSON.stringify(next) === JSON.stringify(value ?? null)) continue
    if (next === null) delete props[propId]
    else props[propId] = next
    await savePage(db, id, { userId, base: { props: page.shas.props }, slots: { props }, source: 'schema', comment: comment(from, to.type), forceNew: true })
    done++
  }
  return { done, skipped }
}
