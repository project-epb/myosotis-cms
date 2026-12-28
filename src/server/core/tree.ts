import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm'
import { chunk, type DB } from '../db'
import * as t from '../db/schema'
import { CHILDREN_CAP } from '@/shared/model'
import { NONE, VIEW, accessWhere, levelOf, type Reader } from './access'

// The sidebar tree and everything that needs a page's title, icon or place, read on demand: one parent's
// children at a time, or pages by id. Nothing here reads a whole workspace (D1 bills rows read).

export interface TreeEntry {
  id: string, parentId: string | null, workspaceId: string, kind: 'page' | 'collection', title: string, sortKey: string,
  memberAccess: number, isPublic: boolean, icon: string | null, bodyLen: number, contentModel: 'markdown' | 'tsx' | 'css' | 'canvas' | 'slides', updatedAt: number,
  /** The reader's level on this page (see core/access). */
  access: number
  /** Live children, whoever may see them, up to CHILDREN_CAP: counted from page_live_parent_idx alone. */
  children: number
}

const entry = {
  id: t.page.id, parentId: t.page.parentId, workspaceId: t.page.workspaceId, kind: t.page.kind, title: t.page.title, sortKey: t.page.sortKey,
  memberAccess: t.page.memberAccess, isPublic: t.page.isPublic, icon: t.page.icon, bodyLen: t.page.bodyLen, contentModel: t.page.contentModel, updatedAt: t.page.updatedAt,
  children: sql<number>`(select count(*) from (select 1 from page c where c.parent_id = "page"."id" and c.deleted_at is null limit ${sql.raw(String(CHILDREN_CAP))}))`.as('children'),
}
type EntryRow = Omit<TreeEntry, 'access'> & { personal: number | null }

/** The columns of an entry, with the reader's own page_access level on each page. */
export const entryFor = (r: Pick<Reader, 'userId' | 'personal'>) => ({
  ...entry,
  personal: (r.userId && r.personal
    ? sql<number | null>`(select pa.level from page_access pa where pa.page_id = "page"."id" and pa.user_id = ${r.userId})`
    : sql<number | null>`null`).as('personal'),
})

/** Rows with the reader's level on each; those they may not see are dropped. */
export function withAccess(r: Reader, rows: EntryRow[]): TreeEntry[] {
  return rows.map(({ personal, ...p }) => ({ ...p, access: levelOf(r, p, personal ?? NONE) })).filter(p => p.access >= VIEW)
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
  const live = and(isNull(t.page.deletedAt), accessWhere(r, VIEW, 'page', req.parent !== null && { childrenOf: req.parent }), req.parent === null ? eq(t.page.workspaceId, r.workspaceId) : undefined)
  const limit = Math.min(TREE_MAX, Math.max(1, req.limit ?? TREE_PAGE))
  if (req.parent === null) {
    const top$ = db.select(entryFor(r)).from(t.page)
      .where(and(isNull(t.page.parentId), live, req.after ? gt(t.page.sortKey, req.after) : undefined))
      .orderBy(t.page.sortKey).limit(limit + 1)
    const shared$ = !req.after && r.userId && r.personal ? db.select(entryFor(r)).from(t.page)
      .innerJoin(t.pageGrant, eq(t.pageGrant.pageId, t.page.id))
      .where(and(eq(t.pageGrant.userId, r.userId), sql`${t.page.parentId} is not null`, isNull(t.page.deletedAt), accessWhere(r, VIEW, 'page', true),
        sql`not exists (select 1 from page pp where pp.id = "page"."parent_id" and pp.deleted_at is null and ${accessWhere(r, VIEW, 'pp', true)})`)) : null
    const [rows, shared] = shared$ ? await db.batch([top$, shared$]) : [await top$, []]
    const top = rows.slice(0, limit)
    const nodes = [...top, ...shared].sort((a, b) => a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0)
    return { parent: null, nodes: withAccess(r, nodes), next: rows.length > limit ? top.at(-1)!.sortKey : null }
  }
  const rows = await db.select(entryFor(r)).from(t.page)
    .where(and(eq(t.page.parentId, req.parent), live, req.after ? gt(t.page.sortKey, req.after) : undefined))
    .orderBy(t.page.sortKey).limit(limit + 1)
  const more = rows.length > limit
  const page = rows.slice(0, limit)
  return { parent: req.parent, nodes: withAccess(r, page), next: more ? page.at(-1)!.sortKey : null }
}

/** Tree entries of `ids` the reader may see; others are left out. */
export async function treeEntries(db: DB, r: Reader, ids: string[]): Promise<TreeEntry[]> {
  // accessWhere and the entry bind up to ~8 parameters of their own.
  const rows = (await Promise.all(chunk([...new Set(ids)], 1.2).map(c =>
    db.select(entryFor(r)).from(t.page).where(and(inArray(t.page.id, c), isNull(t.page.deletedAt), accessWhere(r, VIEW, 'page', true)))))).flat()
  return withAccess(r, rows)
}

/** Condition: the page is a proper ancestor of one of `ids`. `union` drops repeats, so a cycle ends too. */
export const isAncestorOf = (ids: string[]) => sql`"page"."id" in (with recursive up(id) as (
  select parent_id from page where id in (${sql.join(ids.map(id => sql`${id}`), sql`, `)}) and parent_id is not null
  union select p.parent_id from up join page p on p.id = up.id where p.parent_id is not null) select id from up)`

/** The chain above `parentId`, root first, up to the first page missing from `known`. */
export function chainAbove(parentId: string | null | undefined, known: Map<string, TreeEntry>): TreeEntry[] {
  const chain: TreeEntry[] = []
  for (let cur = parentId ? known.get(parentId) : undefined; cur && !chain.includes(cur); cur = cur.parentId ? known.get(cur.parentId) : undefined) chain.unshift(cur)
  return chain
}

/** Ancestors of each of `ids`, root first, as far up as the reader can see without a gap. */
export async function ancestorChains(db: DB, r: Reader, ids: string[]): Promise<Map<string, TreeEntry[]>> {
  const parentOf = new Map<string, string | null>()
  const known = new Map<string, TreeEntry>()
  // accessWhere and the entry bind up to ~8 parameters of their own.
  await Promise.all(chunk([...new Set(ids)], 1.2).map(async c => {
    const [own, above] = await db.batch([
      db.select({ id: t.page.id, parentId: t.page.parentId }).from(t.page).where(inArray(t.page.id, c)),
      db.select(entryFor(r)).from(t.page).where(and(isAncestorOf(c), isNull(t.page.deletedAt), accessWhere(r, VIEW, 'page', true))),
    ])
    for (const o of own) parentOf.set(o.id, o.parentId)
    for (const e of withAccess(r, above)) known.set(e.id, e)
  }))
  return new Map(ids.map(id => [id, chainAbove(parentOf.get(id), known)]))
}

/** The reader's most recently changed pages in the workspace. */
export async function recentEntries(db: DB, r: Reader, limit = 30): Promise<TreeEntry[]> {
  const rows = await db.select(entryFor(r)).from(t.page)
    .where(and(eq(t.page.workspaceId, r.workspaceId), isNull(t.page.deletedAt), accessWhere(r, VIEW)))
    .orderBy(desc(t.page.updatedAt)).limit(limit)
  return withAccess(r, rows)
}

/** The workspace's collections the reader may see, in sort order. */
export async function collectionEntries(db: DB, r: Reader): Promise<TreeEntry[]> {
  const rows = await db.select(entryFor(r)).from(t.page)
    .where(and(eq(t.page.workspaceId, r.workspaceId), eq(t.page.kind, 'collection'), isNull(t.page.deletedAt), accessWhere(r, VIEW)))
  return withAccess(r, rows.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN')))
}
