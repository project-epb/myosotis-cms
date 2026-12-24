import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm'
import { chunk, type DB } from '../db'
import * as t from '../db/schema'
import { NONE, VIEW, accessWhere, levelOf, type Reader } from './access'

// The sidebar tree and everything that needs a page's title, icon or place, read on demand: one parent's
// children at a time, or pages by id. Nothing here reads a whole workspace (D1 bills rows read).

export interface TreeEntry {
  id: string, parentId: string | null, workspaceId: string, kind: 'page' | 'collection', title: string, sortKey: string,
  memberAccess: number, isPublic: boolean, icon: string | null, bodyLen: number, contentModel: 'markdown' | 'tsx' | 'css', updatedAt: number,
  /** The reader's level on this page (see core/access). */
  access: number
  /** Live children, whoever may see them: counted from page_live_parent_idx alone. */
  children: number
}

const entry = {
  id: t.page.id, parentId: t.page.parentId, workspaceId: t.page.workspaceId, kind: t.page.kind, title: t.page.title, sortKey: t.page.sortKey,
  memberAccess: t.page.memberAccess, isPublic: t.page.isPublic, icon: t.page.icon, bodyLen: t.page.bodyLen, contentModel: t.page.contentModel, updatedAt: t.page.updatedAt,
  children: sql<number>`(select count(*) from page c where c.parent_id = "page"."id" and c.deleted_at is null)`.as('children'),
}
type EntryRow = Omit<TreeEntry, 'access'>

/** Rows the SQL access filter already let through, with the reader's level on each. */
async function withAccess(db: DB, r: Reader, rows: EntryRow[]): Promise<TreeEntry[]> {
  const personal = new Map<string, number>()
  if (r.userId && r.personal) {
    for (const c of chunk(rows.map(p => p.id), 1)) {
      const own = await db.select({ pageId: t.pageAccess.pageId, level: t.pageAccess.level }).from(t.pageAccess)
        .where(and(eq(t.pageAccess.userId, r.userId), inArray(t.pageAccess.pageId, c)))
      for (const o of own) personal.set(o.pageId, o.level)
    }
  }
  return rows.map(p => ({ ...p, access: levelOf(r, p, personal.get(p.id) ?? NONE) })).filter(p => p.access >= VIEW)
}

export interface TreeListRequest { parent: string | null, after?: string | null, limit?: number }
export interface TreeList { parent: string | null, nodes: TreeEntry[], next: string | null }

export const TREE_PAGE = 100
const TREE_MAX = 500

/**
 * One parent's live children the reader may see, in sort order, from `after` (a sortKey) on; `next` continues.
 * The top level (parent null) is the workspace's top-level pages, paged the same way; its first page also holds
 * the pages shared with the reader whose parent they cannot see (few, and outside the cursor's order).
 */
export async function treeList(db: DB, r: Reader, req: TreeListRequest): Promise<TreeList> {
  const live = and(isNull(t.page.deletedAt), eq(t.page.workspaceId, r.workspaceId), accessWhere(r, VIEW))
  const limit = Math.min(TREE_MAX, Math.max(1, req.limit ?? TREE_PAGE))
  if (req.parent === null) {
    const rows = await db.select(entry).from(t.page)
      .where(and(isNull(t.page.parentId), live, req.after ? gt(t.page.sortKey, req.after) : undefined))
      .orderBy(t.page.sortKey).limit(limit + 1)
    const top = rows.slice(0, limit)
    const shared = !req.after && r.userId && r.personal ? await db.select(entry).from(t.page)
      .innerJoin(t.pageGrant, eq(t.pageGrant.pageId, t.page.id))
      .where(and(eq(t.pageGrant.userId, r.userId), sql`${t.page.parentId} is not null`, live,
        sql`not exists (select 1 from page pp where pp.id = "page"."parent_id" and pp.deleted_at is null and ${accessWhere(r, VIEW, 'pp')})`)) : []
    const nodes = [...top, ...shared].sort((a, b) => a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0)
    return { parent: null, nodes: await withAccess(db, r, nodes), next: rows.length > limit ? top.at(-1)!.sortKey : null }
  }
  const rows = await db.select(entry).from(t.page)
    .where(and(eq(t.page.parentId, req.parent), live, req.after ? gt(t.page.sortKey, req.after) : undefined))
    .orderBy(t.page.sortKey).limit(limit + 1)
  const more = rows.length > limit
  const page = rows.slice(0, limit)
  return { parent: req.parent, nodes: await withAccess(db, r, page), next: more ? page.at(-1)!.sortKey : null }
}

/** Tree entries of `ids` the reader may see; others are left out. */
export async function treeEntries(db: DB, r: Reader, ids: string[]): Promise<TreeEntry[]> {
  const rows: EntryRow[] = []
  // accessWhere binds up to ~6 parameters of its own.
  for (const c of chunk([...new Set(ids)], 1.2)) {
    rows.push(...await db.select(entry).from(t.page).where(and(inArray(t.page.id, c), isNull(t.page.deletedAt), accessWhere(r, VIEW))))
  }
  return withAccess(db, r, rows)
}

/**
 * Ancestors of each of `ids`, root first, as far up as the reader can see without a gap. Walks one level per
 * query for all of them together; trees are shallow.
 */
export async function ancestorChains(db: DB, r: Reader, ids: string[]): Promise<Map<string, TreeEntry[]>> {
  const parentOf = new Map<string, string | null>()
  for (const c of chunk([...new Set(ids)], 1)) {
    for (const row of await db.select({ id: t.page.id, parentId: t.page.parentId }).from(t.page).where(inArray(t.page.id, c))) parentOf.set(row.id, row.parentId)
  }
  const known = new Map<string, TreeEntry>()
  let want = [...new Set([...parentOf.values()].filter((p): p is string => !!p))]
  // One level per round; a parent the reader may not see is not returned and ends that chain.
  for (let guard = 0; want.length && guard < 64; guard++) {
    const found = await treeEntries(db, r, want)
    for (const e of found) { known.set(e.id, e); parentOf.set(e.id, e.parentId) }
    want = [...new Set(found.map(e => e.parentId).filter((p): p is string => !!p && !known.has(p)))]
  }
  const out = new Map<string, TreeEntry[]>()
  for (const id of ids) {
    const chain: TreeEntry[] = []
    for (let cur = parentOf.get(id); cur && known.has(cur); cur = parentOf.get(cur)) chain.unshift(known.get(cur)!)
    out.set(id, chain)
  }
  return out
}

/** The reader's most recently changed pages in the workspace. */
export async function recentEntries(db: DB, r: Reader, limit = 30): Promise<TreeEntry[]> {
  const rows = await db.select(entry).from(t.page)
    .where(and(eq(t.page.workspaceId, r.workspaceId), isNull(t.page.deletedAt), accessWhere(r, VIEW)))
    .orderBy(desc(t.page.updatedAt)).limit(limit)
  return withAccess(db, r, rows)
}

/** The workspace's collections the reader may see, in sort order. */
export async function collectionEntries(db: DB, r: Reader): Promise<TreeEntry[]> {
  const rows = await db.select(entry).from(t.page)
    .where(and(eq(t.page.workspaceId, r.workspaceId), eq(t.page.kind, 'collection'), isNull(t.page.deletedAt), accessWhere(r, VIEW)))
  return withAccess(db, r, rows.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN')))
}
