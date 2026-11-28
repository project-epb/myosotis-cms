import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import { chunk, type DB } from '../db'
import * as t from '../db/schema'
import { HttpError } from './pages'

// deletePage stamps a whole subtree with one deleted_at, so "deleted together" = same stamp under the root.
// A trash entry is a deleted page whose parent is alive, gone, or was deleted at another time.

type Deleted = { id: string, parentId: string | null, title: string, kind: 'page' | 'collection', deletedAt: number }

async function deletedPages(db: DB): Promise<Deleted[]> {
  const rows = await db.select({ id: t.page.id, parentId: t.page.parentId, title: t.page.title, kind: t.page.kind, deletedAt: t.page.deletedAt })
    .from(t.page).where(isNotNull(t.page.deletedAt))
  return rows as Deleted[]
}

function batchOf(all: Deleted[], root: Deleted): string[] {
  const ids = [root.id]
  for (let i = 0; i < ids.length; i++) {
    for (const p of all) if (p.parentId === ids[i] && p.deletedAt === root.deletedAt) ids.push(p.id)
  }
  return ids
}

function isRoot(byId: Map<string, Deleted>, p: Deleted) {
  const parent = p.parentId ? byId.get(p.parentId) : undefined
  return !parent || parent.deletedAt !== p.deletedAt
}

export async function listTrash(db: DB) {
  const all = await deletedPages(db)
  const byId = new Map(all.map(p => [p.id, p]))
  return all.filter(p => isRoot(byId, p))
    .map(p => ({ id: p.id, title: p.title, kind: p.kind, deletedAt: p.deletedAt, count: batchOf(all, p).length }))
    .sort((a, b) => b.deletedAt - a.deletedAt)
}

async function trashRoot(db: DB, id: string) {
  const all = await deletedPages(db)
  const byId = new Map(all.map(p => [p.id, p]))
  const root = byId.get(id)
  if (!root || !isRoot(byId, root)) throw new HttpError(404, '回收站里没有这个页面')
  return { root, ids: batchOf(all, root) }
}

/** Restore a trash entry with everything deleted along with it; it goes back to its parent, or to the top level. */
export async function restorePage(db: DB, id: string) {
  const { root, ids } = await trashRoot(db, id)
  const [parent] = root.parentId
    ? await db.select({ id: t.page.id }).from(t.page).where(and(eq(t.page.id, root.parentId), isNull(t.page.deletedAt)))
    : []
  const [self] = await db.select({ slug: t.page.slug }).from(t.page).where(eq(t.page.id, id))
  const parentId = parent ? root.parentId : null
  // A live sibling may have taken the slug meanwhile; the restored page gives it up.
  let slug = self?.slug ?? null
  if (slug) {
    const [clash] = await db.select({ id: t.page.id }).from(t.page)
      .where(and(parentId ? eq(t.page.parentId, parentId) : isNull(t.page.parentId), eq(t.page.slug, slug), isNull(t.page.deletedAt)))
    if (clash) slug = null
  }
  await db.update(t.page).set({ parentId, slug }).where(eq(t.page.id, id))
  for (const c of chunk(ids, 1)) await db.update(t.page).set({ deletedAt: null }).where(inArray(t.page.id, c))
  return { restored: ids, parentId }
}

/**
 * Permanently remove a trash entry. Content bodies and file references are left for the sweep, which
 * drops content no slot points at and then marks unreferenced files as orphans.
 */
export async function purgePage(db: DB, id: string) {
  const { ids } = await trashRoot(db, id)
  for (const c of chunk(ids, 1)) {
    const revs = (await db.select({ id: t.revision.id }).from(t.revision).where(inArray(t.revision.pageId, c))).map(r => r.id)
    for (const r of chunk(revs, 1)) await db.delete(t.slot).where(inArray(t.slot.revId, r))
    await db.batch([
      db.delete(t.revision).where(inArray(t.revision.pageId, c)),
      db.delete(t.propValue).where(inArray(t.propValue.pageId, c)),
      db.delete(t.relation).where(inArray(t.relation.fromPage, c)),
      db.delete(t.pageLink).where(inArray(t.pageLink.fromPage, c)),
      db.delete(t.page).where(inArray(t.page.id, c)),
    ])
    await db.run(sql`delete from page_fts where page_id in (${sql.join(c.map(i => sql`${i}`), sql`, `)})`)
  }
  return { purged: ids }
}
