import { and, desc, eq, gte, inArray, isNull } from 'drizzle-orm'
import { chunk, type DB } from '../db'
import * as t from '../db/schema'
import { HttpError, getCollectionSchema, loadPage, loadRevision, savePage } from './pages'
import { EDIT, accessWhere, pageLevel, permitted, type Reader } from './access'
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

/** Titles of relation targets `r` may read, for relation → text; a value may hold any page id. */
async function titlesFor(db: DB, r: Reader, from: PropertyDef, values: PropValue[]) {
  const titles = new Map<string, string>()
  if (from.type !== 'relation') return titles
  const seen = await permitted(db, r, [...new Set(values.flatMap(v => Array.isArray(v) ? v : []))])
  const ids = [...seen]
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
export async function convertProperty(db: DB, r: Reader, userId: string, collectionId: string, propId: string, to: PropType, preview: boolean) {
  if (!(to in PROP_TYPE_LABEL)) throw new HttpError(400, '未知的属性类型')
  const schema = await getCollectionSchema(db, collectionId)
  const from = schema?.properties.find(p => p.id === propId)
  if (!schema || !from) throw new HttpError(404, '属性不存在')
  if (from.type === to) return preview ? { changed: 0, cleared: 0 } : { from, ids: [] }
  const members = await memberValues(db, collectionId, propId)
  const next = convertedDef(from, to, members.map(m => m.value))
  const titles = await titlesFor(db, r, from, members.map(m => m.value))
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
    const next = convertValue(value, from, to, await titlesFor(db, r, from, [value ?? null]))
    if (JSON.stringify(next) === JSON.stringify(value ?? null)) continue
    if (next === null) delete props[propId]
    else props[propId] = next
    await savePage(db, id, { userId, base: { props: page.shas.props }, slots: { props }, source: 'schema', comment: comment(from, to.type), forceNew: true })
    done++
  }
  return { done, skipped }
}

/** Whether `v` still has the shape `def` stores: a value the type change has not reached fits the old type. */
function fitsShape(v: PropValue, def: PropertyDef) {
  switch (def.type) {
    case 'text': case 'url': case 'select': return typeof v === 'string'
    case 'number': return typeof v === 'number'
    case 'checkbox': return typeof v === 'boolean'
    case 'date': return typeof v === 'object' && v !== null && !Array.isArray(v)
    case 'multi_select': case 'relation': case 'files': return Array.isArray(v)
  }
}
const SELECTS = new Set(['select', 'multi_select'])
/**
 * A value written under the new type although it has the old type's shape: option ids of the new select property,
 * from a type whose values are not option ids (text → select, relation → multi_select). Between select and
 * multi_select the old values are option ids too, so they never count.
 */
const writtenAsNew = (v: PropValue, from: PropertyDef, to: PropertyDef) => SELECTS.has(to.type) && !SELECTS.has(from.type)
  && (Array.isArray(v) ? v : [v]).every(x => typeof x === 'string' && !!to.options?.some(o => o.id === x))

/**
 * Members a type change has not reached yet, for an agent continuing it in later calls. The latest collection
 * revision (source schema) that changed this property's type gives the definition before it. A member is done when
 * this conversion wrote a revision for it since then (same comment), or when its value no longer has the old type's
 * shape (someone set it under the new type). Members `reader` may not edit are left out: convertValues would skip
 * them on every call.
 */
export async function pendingConversion(db: DB, reader: Reader, collectionId: string, propId: string) {
  const current = (await getCollectionSchema(db, collectionId))?.properties.find(p => p.id === propId)
  if (!current) throw new HttpError(404, '属性不存在')
  const revs = await db.select({ id: t.revision.id, parentRevId: t.revision.parentRevId, createdAt: t.revision.createdAt }).from(t.revision)
    .where(and(eq(t.revision.pageId, collectionId), eq(t.revision.source, 'schema'))).orderBy(desc(t.revision.createdAt)).limit(20)
  for (const r of revs) {
    if (!r.parentRevId) continue
    const [after, before] = await Promise.all([loadRevision(db, r.id), loadRevision(db, r.parentRevId)])
    const to = after.slots.schema?.properties.find(p => p.id === propId)
    const from = before.slots.schema?.properties.find(p => p.id === propId)
    if (!to || !from || to.type === from.type) continue
    // A later change of type supersedes this one.
    if (to.type !== current.type) return null
    const members = (await memberValues(db, collectionId, propId)).filter(m => fitsShape(m.value, from) && !writtenAsNew(m.value, from, current))
    const converted = new Set<string>()
    for (const c of chunk(members.map(m => m.id), 4)) {
      for (const x of await db.selectDistinct({ id: t.revision.pageId }).from(t.revision).where(and(
        inArray(t.revision.pageId, c), eq(t.revision.source, 'schema'), eq(t.revision.comment, comment(from, current.type)), gte(t.revision.createdAt, r.createdAt),
      ))) converted.add(x.id)
    }
    const titles = await titlesFor(db, reader, from, members.map(m => m.value))
    const ids = members.filter(m => !converted.has(m.id) && JSON.stringify(convertValue(m.value, from, current, titles)) !== JSON.stringify(m.value)).map(m => m.id)
    const editable = new Set<string>()
    for (const c of chunk(ids, 1)) {
      for (const x of await db.select({ id: t.page.id }).from(t.page).where(and(inArray(t.page.id, c), accessWhere(reader, EDIT, 'page', true)))) editable.add(x.id)
    }
    return { from, ids: ids.filter(id => editable.has(id)) }
  }
  return null
}
