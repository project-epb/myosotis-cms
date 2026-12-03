import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { chunk, type DB } from '../db'
import * as t from '../db/schema'
import { HttpError, createPage, getCollectionSchema, loadPage, materialize, savePage } from './pages'
import { uploadFile } from './files'
import { EDIT, FULL, memberRole, pageLevel, type Reader } from './access'
import { SYS, type CollectionSchema, type Props, type ViewDef } from '@/shared/model'

// Bulk imports. Bundles come from scripts/notion/convert.ts (crawler) or src/shared/notion/html.ts (HTML export):
// ids are pre-assigned so relations and mentions can point forward; files use placeholder keys
// (`file:<key>` in bodies, `<key>` in files props) that are swapped for real file ids here.

export interface ImportPage {
  id: string
  parentId: string | null
  kind: 'page' | 'collection'
  title: string
  main: string
  props?: Props
  schema?: CollectionSchema
  views?: ViewDef[]
  createdAt?: number
  sortKey?: string
}

export interface ImportBundle {
  reset?: boolean
  pages: ImportPage[]
  files: { key: string, name: string, mime: string, base64: string }[]
}

function fileSwapper(keyToId: Map<string, string>) {
  const body = (md: string) => md.replace(/file:(fk_[A-Za-z0-9]+)/g, (m, key) => keyToId.has(key) ? `file:${keyToId.get(key)}` : m)
  const props = (p: Props = {}): Props => Object.fromEntries(Object.entries(p).map(([k, v]) =>
    [k, Array.isArray(v) ? v.map(x => keyToId.get(x) ?? x) : typeof v === 'string' ? body(v) : v]))
  return { body, props }
}

/**
 * Dev/migration import (gated by DEV_IMPORT), for the crawler's bundles. Large bundles are sent in batches (each
 * request stays well inside Worker limits): pages must arrive parent-first; `reset` only on the first batch. Files
 * are uploaded separately through /api/files and their ids passed in `fileIds` (placeholder key → file id).
 */
export async function importBundle(db: DB, bucket: R2Bucket, userId: string, workspaceId: string, bundle: ImportBundle & { fileIds?: Record<string, string> }) {
  if (bundle.reset) {
    for (const table of [t.page, t.revision, t.slot, t.content, t.propValue, t.relation, t.pageLink, t.pageSlug, t.pageAccess, t.pageGrant, t.fileRef, t.viewOwner]) await db.delete(table)
    await db.run(sql`delete from page_fts`)
  }
  const keyToId = new Map<string, string>(Object.entries(bundle.fileIds ?? {}))
  for (const f of bundle.files ?? []) {
    const bin = Uint8Array.from(atob(f.base64), ch => ch.charCodeAt(0))
    const row = await uploadFile(db, bucket, workspaceId, bin.buffer, f.name, f.mime)
    keyToId.set(f.key, row.id)
  }
  const swap = fileSwapper(keyToId)
  for (const p of bundle.pages) {
    await createPage(db, {
      id: p.id, userId, parentId: p.parentId, workspaceId, kind: p.kind, title: p.title, createdAt: p.createdAt, sortKey: p.sortKey,
      main: swap.body(p.main), props: swap.props(p.props), schema: p.schema, views: p.views,
    })
  }
  return { pages: bundle.pages.length, files: bundle.files?.length ?? 0 }
}

/** Second migration pass: relations, titles and links are only complete once every page exists. */
export async function rematerializeAll(db: DB, offset: number, limit: number) {
  const ids = await db.select({ id: t.page.id }).from(t.page).where(isNull(t.page.deletedAt)).orderBy(t.page.id).limit(limit).offset(offset)
  for (const { id } of ids) await materialize(db, id)
  return { done: ids.length }
}

// ---------- user-facing import (Notion HTML export) ----------

export const IMPORT_BATCH = 50
const PAGE_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/
/** System props an import may set; access, publishing and slugs stay with the people who manage the page. */
const IMPORT_SYS = new Set<string>([SYS.icon, SYS.cover, 'sys.cover_position', SYS.description])
function importProps(props: Props = {}): Props {
  return Object.fromEntries(Object.entries(props).filter(([k]) => !k.startsWith('sys.') || IMPORT_SYS.has(k)))
}

/**
 * Before anything is written: which of the import's pages exist already, and the schemas of those that are
 * collections (the client aligns its properties with them, see shared/notion/align). A page of another
 * workspace, or one in the trash, stops the whole import, so nothing is half-imported.
 */
export async function importCheck(db: DB, workspaceId: string, ids: string[]) {
  const existing: string[] = []
  const collections: Record<string, CollectionSchema> = {}
  const blocked: { id: string, title: string, reason: string }[] = []
  for (const c of chunk([...new Set(ids)], 1)) {
    const rows = await db.select({ id: t.page.id, title: t.page.title, kind: t.page.kind, workspaceId: t.page.workspaceId, deletedAt: t.page.deletedAt }).from(t.page).where(inArray(t.page.id, c))
    for (const r of rows) {
      if (r.workspaceId !== workspaceId) blocked.push({ id: r.id, title: r.title, reason: '已导入到另一个工作区' })
      else if (r.deletedAt) blocked.push({ id: r.id, title: r.title, reason: '在回收站中，恢复或彻底删除后再导入' })
      else existing.push(r.id)
    }
    if (!blocked.length) for (const r of rows) if (r.kind === 'collection') collections[r.id] = await getCollectionSchema(db, r.id) ?? { properties: [] }
  }
  if (blocked.length) throw new HttpError(409, `有 ${blocked.length} 个页面无法导入：${blocked.slice(0, 5).map(b => `「${b.title || '无标题'}」${b.reason}`).join('；')}`, { blocked })
  return { existing, collections }
}

/** Schema of an existing collection plus what the import adds: new properties and new options. Existing ones stay. */
function mergeSchema(cur: CollectionSchema | undefined, incoming: CollectionSchema): CollectionSchema {
  const props = (cur?.properties ?? []).map(p => ({ ...p, ...(p.options ? { options: [...p.options] } : {}) }))
  for (const p of incoming.properties) {
    const have = props.find(x => x.id === p.id)
    if (!have) { props.push(p); continue }
    if (have.options && p.options) for (const o of p.options) if (!have.options.some(x => x.id === o.id)) have.options.push(o)
  }
  return { properties: props }
}

/**
 * One batch of pages, parents first. A page that exists (same workspace, see importCheck) gets a new revision of
 * its title, body and properties and stays where it is; a collection keeps its properties and views and gains the
 * import's new ones. A new page goes under its bundle parent, or under `parentId` for the export's roots.
 */
export async function importPages(db: DB, r: Reader, userId: string, workspaceId: string, input: { parentId: string | null, pages: ImportPage[], fileIds: Record<string, string> }) {
  if (input.pages.length > IMPORT_BATCH) throw new HttpError(400, `每批最多 ${IMPORT_BATCH} 个页面`)
  const swap = fileSwapper(new Map(Object.entries(input.fileIds ?? {})))
  const levels = new Map<string, number>()
  const levelOf = async (id: string) => {
    if (!levels.has(id)) levels.set(id, await pageLevel(db, r, id))
    return levels.get(id)!
  }
  let topLevel: boolean | null = null
  const out = { created: 0, updated: 0, unchanged: 0 }
  for (const p of input.pages) {
    if (!PAGE_ID.test(p.id)) throw new HttpError(400, `页面 id 格式不对：${p.id}`)
    const main = swap.body(p.main ?? '')
    const props = importProps(swap.props(p.props))
    const [row] = await db.select({ workspaceId: t.page.workspaceId, deletedAt: t.page.deletedAt, kind: t.page.kind }).from(t.page).where(eq(t.page.id, p.id))
    if (row) {
      if (row.workspaceId !== workspaceId || row.deletedAt) throw new HttpError(409, `页面 ${p.id} 不能更新：不在这个工作区或已删除`)
      if (await levelOf(p.id) < EDIT) throw new HttpError(403, `没有「${p.title || '无标题'}」的编辑权限`)
      const cur = await loadPage(db, p.id)
      const slots: { main?: string, props?: Props, schema?: CollectionSchema, views?: ViewDef[] } = {}
      const nextProps = { ...cur.slots.props, ...props, [SYS.title]: p.title }
      if (JSON.stringify(nextProps) !== JSON.stringify(cur.slots.props ?? {})) slots.props = nextProps
      if (main !== (cur.slots.main ?? '')) slots.main = main
      if (row.kind === 'collection' && p.schema) {
        const merged = mergeSchema(cur.slots.schema, p.schema)
        if (JSON.stringify(merged) !== JSON.stringify(cur.slots.schema ?? { properties: [] })) {
          if (await levelOf(p.id) < FULL) throw new HttpError(403, `给集合「${p.title || '无标题'}」添加属性需要完全访问权限`)
          slots.schema = merged
        }
        // Views the import brings (the HTML export's tables, embedded by id in bodies) join; existing ones stay.
        const views = cur.slots.views ?? []
        const added = (p.views ?? []).filter(v => !views.some(x => x.id === v.id))
        if (added.length) slots.views = [...views, ...added]
      }
      if (!Object.keys(slots).length) { out.unchanged++; continue }
      await savePage(db, p.id, { userId, base: cur.shas, slots, source: 'import', comment: '从 Notion 导入', forceNew: true })
      out.updated++
      continue
    }
    const parentId = p.parentId ?? input.parentId
    if (parentId) {
      const [parent] = await db.select({ workspaceId: t.page.workspaceId }).from(t.page).where(and(eq(t.page.id, parentId), isNull(t.page.deletedAt)))
      if (!parent || parent.workspaceId !== workspaceId) throw new HttpError(400, '父页面不存在')
      if (await levelOf(parentId) < EDIT) throw new HttpError(403, '没有目标页面的编辑权限')
    } else {
      topLevel ??= ['owner', 'member'].includes(await memberRole(db, workspaceId, userId) ?? '')
      if (!topLevel) throw new HttpError(403, '只有工作区成员可以导入到顶层')
    }
    await createPage(db, {
      id: p.id, userId, parentId, workspaceId, kind: p.kind, title: p.title, main, props, schema: p.schema, views: p.views,
      // Roots go to the end of where they are imported; the bundle orders everything below them.
      sortKey: p.parentId ? p.sortKey : undefined, source: 'import',
    })
    out.created++
  }
  return out
}

/** Last pass, once every page exists: links, relations and titles that pointed forward resolve now. */
export async function importFinish(db: DB, workspaceId: string, ids: string[]) {
  if (ids.length > IMPORT_BATCH) throw new HttpError(400, `每批最多 ${IMPORT_BATCH} 个页面`)
  const rows: { id: string }[] = []
  for (const c of chunk(ids, 1)) rows.push(...await db.select({ id: t.page.id }).from(t.page).where(and(inArray(t.page.id, c), eq(t.page.workspaceId, workspaceId), isNull(t.page.deletedAt))))
  for (const { id } of rows) await materialize(db, id)
  return { done: rows.length }
}
