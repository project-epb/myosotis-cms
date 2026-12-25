import { and, count, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm'
import { chunk, type DB } from '../db'
import * as t from '../db/schema'
import { HttpError, assemblePage, getCollectionSchema, loadPage, pageQueries, pageTitles, type LoadedPage } from './pages'
import { BOARD_ROWS } from '@/shared/board'
import { SYS, decodeSlot, type CollectionSchema, type PropertyDef, type Props, type ViewFilter, type ViewSort } from '@/shared/model'
import { VIEW, accessWhere, pageReaderQuery, permitted, resolvePageReader, type Reader } from './access'

export type { Row } from '@/shared/view'
import type { Row } from '@/shared/view'

const readable = (r: Reader | undefined): SQL[] => r ? [accessWhere(r, VIEW, 'page', true)] : []

export interface RowQuery {
  reader?: Reader
  filters?: ViewFilter[]
  sorts?: ViewSort[]
  /** Omitted: every matching row. */
  limit?: number
  offset?: number
  /** Also give each row's props sha (`bases`), what a save of its properties is checked against. */
  withBases?: boolean
}

const PAGE_COLUMNS: Record<string, SQL> = {
  [SYS.title]: sql`"page"."title"`,
  'sys.created': sql`"page"."created_at"`,
  'sys.updated': sql`"page"."updated_at"`,
}
const EMPTY_JSON = sql`('null', '""', '[]', 'false')`
const LIST_TYPES = new Set(['multi_select', 'relation', 'files'])

/**
 * A collection's members as a view shows them, filtered, sorted and sliced in SQL, limited to what `reader`
 * may see. Sorting reads prop_value's sortable columns (value_num, then value_text: option names, a date's
 * start, a list's length); text compares by code point. Ties keep the manual order. Property values are read
 * for the returned rows only.
 */
export async function queryRows(db: DB, collectionId: string, schema: CollectionSchema, q: RowQuery = {}): Promise<{ rows: Row[], total: number, bases?: Map<string, string> }> {
  const defs = new Map(schema.properties.map(p => [p.id, p]))
  const filters = q.filters ?? [], sorts = q.sorts ?? []
  // One join per property a filter or sort reads.
  const alias = new Map<string, SQL>()
  const joins: SQL[] = []
  const col = (prop: string) => {
    if (!alias.has(prop)) {
      const a = sql.raw(`"v${alias.size}"`)
      alias.set(prop, a)
      joins.push(sql` left join prop_value ${a} on ${a}.page_id = "page"."id" and ${a}.property_id = ${prop}`)
    }
    return alias.get(prop)!
  }
  const conds = filters.map(f => filterSql(f, defs.get(f.property), col))
  const filterJoins = [...joins]
  const order = sorts.flatMap(s => {
    const dir = sql.raw(s.direction === 'desc' ? 'desc' : 'asc')
    const own = PAGE_COLUMNS[s.property]
    if (own) return [sql`${own} ${dir}`]
    const v = col(s.property)
    return [sql`${v}.value_num ${dir} nulls last`, sql`${v}.value_text ${dir} nulls last`]
  })
  const where = sql.join([sql`"page"."parent_id" = ${collectionId}`, sql`"page"."deleted_at" is null`, ...readable(q.reader), ...conds], sql` and `)
  const slice = q.limit === undefined ? sql`` : sql` limit ${q.limit} offset ${q.offset ?? 0}`
  const members = await db.all<{ id: string, title: string, slug: string | null, isPublic: number, createdAt: number, updatedAt: number, coverFile: string | null }>(sql`
    select "page"."id" as id, "page"."title" as title, "page"."slug" as slug, "page"."is_public" as isPublic,
      "page"."created_at" as createdAt, "page"."updated_at" as updatedAt, "page"."cover_file" as coverFile
    from page${sql.join(joins, sql``)} where ${where}
    order by ${sql.join([...order, sql`"page"."sort_key"`], sql`, `)}${slice}`)
  // A short page ends the list, unless it is empty past the end; only then is the count unknown.
  const offset = q.offset ?? 0
  const total = q.limit === undefined || (members.length < q.limit && (offset === 0 || members.length > 0))
    ? offset + members.length
    : (await db.all<{ n: number }>(sql`select count(*) as n from page${sql.join(filterJoins, sql``)} where ${where}`))[0].n
  // Before the values: an edit in between then makes a later save conflict instead of overwriting it unseen.
  const bases = q.withBases ? await propsShas(db, members.map(m => m.id)) : undefined
  const byPage = await valuesOf(db, collectionId, members.map(m => m.id), q.limit === undefined)
  return {
    total, bases,
    rows: members.map(m => ({
      id: m.id, title: m.title, slug: m.slug, isPublic: !!m.isPublic, createdAt: m.createdAt, updatedAt: m.updatedAt, coverFile: m.coverFile,
      props: byPage.get(m.id) ?? {},
    })),
  }
}

async function propsShas(db: DB, ids: string[]) {
  const rows = (await Promise.all(chunk(ids, 1).map(c => db.select({ id: t.page.id, sha: t.slot.contentSha1 }).from(t.page)
    .innerJoin(t.slot, and(eq(t.slot.revId, t.page.latestRevId), eq(t.slot.role, 'props'))).where(inArray(t.page.id, c))))).flat()
  return new Map(rows.map(r => [r.id, r.sha]))
}

/** Property values of `ids`; `all` reads the whole collection's in one query instead of by id. */
async function valuesOf(db: DB, collectionId: string, ids: string[], all: boolean) {
  const cols = { pageId: t.propValue.pageId, propertyId: t.propValue.propertyId, valueJson: t.propValue.valueJson }
  const values = all
    ? await db.select(cols).from(t.propValue).innerJoin(t.page, eq(t.page.id, t.propValue.pageId))
      .where(and(eq(t.page.parentId, collectionId), isNull(t.page.deletedAt)))
    : (await Promise.all(chunk(ids, 1).map(c => db.select(cols).from(t.propValue).where(inArray(t.propValue.pageId, c))))).flat()
  const out = new Map<string, Props>()
  for (const v of values) {
    if (!out.has(v.pageId)) out.set(v.pageId, {})
    out.get(v.pageId)![v.propertyId] = JSON.parse(v.valueJson)
  }
  return out
}

/** One view filter as a condition on the member row ("page") and its value row for the property. */
function filterSql(f: ViewFilter, def: PropertyDef | undefined, col: (prop: string) => SQL): SQL {
  const want = String(f.value ?? '')
  if (f.property === SYS.title) {
    const title = sql`"page"."title"`
    switch (f.op) {
      case 'empty': return sql`${title} = ''`
      case 'not_empty': return sql`${title} <> ''`
      case 'is': return sql`${title} = ${want}`
      case 'is_not': return sql`${title} <> ${want}`
      case 'contains': return sql`instr(lower(${title}), lower(${want})) > 0`
      default: return sql`0`
    }
  }
  const v = col(f.property)
  const empty = sql`(${v}.value_json is null or ${v}.value_json in ${EMPTY_JSON})`
  // A member without a value counts as the empty string.
  const is = (): SQL => {
    if (def && LIST_TYPES.has(def.type)) return sql`(case when ${v}.value_json is null then ${want} = '' else exists (select 1 from json_each(${v}.value_json) j where j.value = ${want}) end)`
    if (def?.type === 'checkbox') return sql`((coalesce(${v}.value_json, '') = 'true') = ${f.value === true ? 1 : 0})`
    if (def?.type === 'number') return want === '' ? empty : Number.isFinite(Number(want)) ? sql`(json_type(${v}.value_json) in ('integer', 'real') and ${v}.value_num = ${Number(want)})` : sql`0`
    if (def?.type === 'date') return sql`(coalesce(json_extract(${v}.value_json, '$.start'), '') = ${want})`
    return sql`(coalesce(json_extract(${v}.value_json, '$'), '') = ${want})`
  }
  const num = (op: SQL) => Number.isFinite(Number(f.value)) && f.value !== '' && f.value !== null
    ? sql`(json_type(${v}.value_json) in ('integer', 'real') and ${v}.value_num ${op} ${Number(f.value)})` : sql`0`
  switch (f.op) {
    case 'empty': return empty
    case 'not_empty': return sql`not ${empty}`
    case 'is': return is()
    case 'is_not': return sql`not ${is()}`
    case 'contains': return sql`instr(lower(coalesce(${v}.value_text, '')), lower(${want})) > 0`
    case 'gt': return num(sql`>`)
    case 'lt': return num(sql`<`)
  }
}

/** How many members `queryRows` would return without filters. Counts the parent index, reads no values. */
export async function countMembers(db: DB, collectionId: string, reader?: Reader) {
  const [{ n }] = await db.select({ n: count() }).from(t.page)
    .where(and(eq(t.page.parentId, collectionId), isNull(t.page.deletedAt), ...readable(reader)))
  return n
}

export interface ViewQuery { viewId?: string, filters?: ViewFilter[], sorts?: ViewSort[], offset?: number, limit: number }

/**
 * One page of a collection as a view shows it, limited to what the reader may see: the named view's filters and
 * sorts, or the given ones (a view being edited). `all` counts the members without filters. A named board view comes
 * whole, up to BOARD_ROWS, whatever `limit` says: who embeds it does not know its type before the answer.
 */
export async function queryView(db: DB, reader: Reader, collectionId: string, q: ViewQuery, loaded?: LoadedPage) {
  const col = loaded ?? await loadPage(db, collectionId)
  if (col.page.kind !== 'collection' || col.page.deletedAt) throw new HttpError(404, '集合不存在')
  const schema = col.slots.schema ?? { properties: [] }
  const views = col.slots.views ?? []
  const view = q.viewId ? views.find(v => v.id === q.viewId) : views[0]
  if (q.viewId && !view) throw new HttpError(404, 'view 不存在')
  const filters = q.filters ?? view?.filters ?? [], sorts = q.sorts ?? view?.sorts ?? []
  const limit = q.viewId && view?.type === 'board' ? BOARD_ROWS : q.limit
  const [{ rows, total }, members] = await Promise.all([
    queryRows(db, collectionId, schema, { reader, filters, sorts, limit, offset: q.offset }),
    filters.length ? countMembers(db, collectionId, reader) : null,
  ])
  const all = members ?? total
  const relIds = schema.properties.filter(p => p.type === 'relation').flatMap(p => rows.flatMap(r => (r.props[p.id] as string[] | undefined) ?? []))
  const [seen, found] = await Promise.all([permitted(db, reader, relIds), pageTitles(db, relIds)])
  const titles = Object.fromEntries(Object.entries(found).filter(([id]) => seen.has(id)))
  return { collection: { id: col.page.id, title: col.page.title }, schema, views, view, rows, total, all, titles }
}

/** view ids are unique across collections; find which (live) collection owns one. */
export async function findViewCollection(db: DB, viewId: string): Promise<string | null> {
  const [row] = await db.select({ id: t.viewOwner.collectionId }).from(t.viewOwner)
    .innerJoin(t.page, eq(t.page.id, t.viewOwner.collectionId))
    .where(and(eq(t.viewOwner.viewId, viewId), isNull(t.page.deletedAt)))
  return row?.id ?? null
}

export interface ViewRequest { id: string, limit: number }
/** The first rows of several views for one signed-in person; each collection's access and definition is read once. */
export async function queryViews(db: DB, userId: string, reqs: ViewRequest[]) {
  const owners = new Map((await db.select({ viewId: t.viewOwner.viewId, colId: t.viewOwner.collectionId }).from(t.viewOwner)
    .innerJoin(t.page, eq(t.page.id, t.viewOwner.collectionId))
    .where(and(inArray(t.viewOwner.viewId, reqs.map(r => r.id)), isNull(t.page.deletedAt)))).map(o => [o.viewId, o.colId]))
  const cols = new Map([...new Set(owners.values())].map(id => [id, (async () => {
    const [who, page, slots] = await db.batch([pageReaderQuery(db, userId, id), ...pageQueries(db, id)])
    return { ...resolvePageReader(userId, who[0]), loaded: assemblePage(page, slots) }
  })()]))
  // One view failing leaves the others.
  return Promise.all(reqs.map(async r => {
    try {
      const col = await cols.get(owners.get(r.id) ?? '')
      if (!col || col.level < VIEW) return { id: r.id, status: 404 }
      return { id: r.id, status: 200, data: await queryView(db, col.reader, col.loaded.page.id, { viewId: r.id, limit: r.limit }, col.loaded) }
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e)
      return { id: r.id, status: e instanceof HttpError ? e.status : 500 }
    }
  }))
}

/** What a list of collections says of each: its properties in order, and how many members the reader may see. */
export async function collectionOutlines(db: DB, r: Reader, ids: string[]): Promise<Map<string, { members: number, schema: CollectionSchema }>> {
  if (!ids.length) return new Map()
  const [schemas, counts] = await Promise.all([
    db.select({ id: t.page.id, body: t.content.body }).from(t.page)
      .innerJoin(t.slot, and(eq(t.slot.revId, t.page.latestRevId), eq(t.slot.role, 'schema')))
      .innerJoin(t.content, eq(t.content.sha1, t.slot.contentSha1)).where(inArray(t.page.id, ids)),
    db.select({ id: t.page.parentId, n: count() }).from(t.page)
      .where(and(inArray(t.page.parentId, ids), isNull(t.page.deletedAt), ...readable(r))).groupBy(t.page.parentId),
  ])
  const bodies = new Map(schemas.map(s => [s.id, s.body])), members = new Map(counts.map(c => [c.id, c.n]))
  return new Map(ids.map(id => {
    const body = bodies.get(id)
    return [id, { members: members.get(id) ?? 0, schema: body ? decodeSlot('schema', body) as CollectionSchema : { properties: [] } }]
  }))
}

export { getCollectionSchema }
