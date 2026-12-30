import { and, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import { chunk, type DB } from '../db'
import * as t from '../db/schema'
import { HttpError, materialize, reconcileSlugs, seenBy } from './pages'
import { rebuildPersonalAccess } from './access'
import { isBlank } from './blank'
import { logAction, type By } from './log'
import { bumpEpoch } from '../cache'
import { CHILDREN_CAP } from '@/shared/model'
import { notifyChange } from '../live/notify'
import { bodyUntouched } from '../live/rooms'

// deletePage stamps a whole subtree with one deleted_at, so "deleted together" = same stamp under the root.
// A trash entry is a deleted page whose parent is alive, gone, or was deleted at another time.

type Deleted = { id: string, parentId: string | null, title: string, kind: 'page' | 'collection', deletedAt: number }

async function deletedPages(db: DB, workspaceId: string): Promise<Deleted[]> {
  const rows = await db.select({ id: t.page.id, parentId: t.page.parentId, title: t.page.title, kind: t.page.kind, deletedAt: t.page.deletedAt })
    .from(t.page).where(and(isNotNull(t.page.deletedAt), eq(t.page.workspaceId, workspaceId)))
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

/** Trash entries of a workspace; `keep` filters them (the caller's access). */
export async function listTrash(db: DB, workspaceId: string, keep: (ids: string[]) => Promise<Set<string>>) {
  const all = await deletedPages(db, workspaceId)
  const byId = new Map(all.map(x => [x.id, x]))
  const roots = all.filter(p => isRoot(byId, p))
  const allowed = await keep(roots.map(p => p.id))
  return roots.filter(p => allowed.has(p.id))
    .map(p => ({ id: p.id, title: p.title, kind: p.kind, deletedAt: p.deletedAt, count: batchOf(all, p).length }))
    .sort((a, b) => b.deletedAt - a.deletedAt)
}

async function trashRoot(db: DB, id: string) {
  const [self] = await db.select({ workspaceId: t.page.workspaceId }).from(t.page).where(eq(t.page.id, id))
  if (!self) throw new HttpError(404, '回收站里没有这个页面')
  const all = await deletedPages(db, self.workspaceId)
  const byId = new Map(all.map(p => [p.id, p]))
  const root = byId.get(id)
  if (!root || !isRoot(byId, root)) throw new HttpError(404, '回收站里没有这个页面')
  const ids = batchOf(all, root), below = new Set(ids)
  return { root: { ...root, workspaceId: self.workspaceId }, ids, children: Math.min(CHILDREN_CAP, all.filter(p => p.parentId === id && below.has(p.id)).length) }
}

/** Restore a trash entry with everything deleted along with it; it goes back to its parent, or to the top level. */
export async function restorePage(db: DB, id: string, by: By) {
  const { root, ids, children } = await trashRoot(db, id)
  const [parent] = root.parentId
    ? await db.select({ id: t.page.id }).from(t.page).where(and(eq(t.page.id, root.parentId), isNull(t.page.deletedAt)))
    : []
  const parentId = parent ? root.parentId : null
  await db.update(t.page).set({ parentId }).where(eq(t.page.id, id))
  for (const c of chunk(ids, 1)) await db.update(t.page).set({ deletedAt: null }).where(inArray(t.page.id, c))
  // Slugs were released on delete; take back whichever are still free in the (possibly new) workspace.
  await reconcileSlugs(db, ids, by.userId, '从回收站恢复')
  // The restored page may sit under a new parent (or at the top), which changes what it inherits.
  await rebuildPersonalAccess(db, id)
  const { node, row } = await materialize(db, id)
  await logAction(db, 'restore', root, by, { pages: ids.length })
  notifyChange({ type: 'tree', pageId: id, move: { to: parentId }, node: { ...node, children }, below: ids.length - 1, seen: await seenBy(db, node, true), ...(row ? { row } : {}) })
  return { restored: ids, parentId }
}

/**
 * Remove every row of these pages. Content bodies and file references are left for the sweep, which drops
 * content no slot points at and then marks unreferenced files as orphans.
 */
async function purgeRows(db: DB, ids: string[]) {
  for (const c of chunk(ids, 1)) {
    const revs = (await db.select({ id: t.revision.id }).from(t.revision).where(inArray(t.revision.pageId, c))).map(r => r.id)
    for (const r of chunk(revs, 1)) await db.delete(t.slot).where(inArray(t.slot.revId, r))
    // Before the page rows go: their fts_rowid is how the index rows are found without a scan.
    await db.run(sql`delete from page_fts where rowid in (select fts_rowid from page where id in (${sql.join(c.map(i => sql`${i}`), sql`, `)}) and fts_rowid is not null)`)
    await db.batch([
      db.delete(t.revision).where(inArray(t.revision.pageId, c)),
      db.delete(t.pageText).where(inArray(t.pageText.pageId, c)),
      db.delete(t.propValue).where(inArray(t.propValue.pageId, c)),
      db.delete(t.relation).where(inArray(t.relation.fromPage, c)),
      db.delete(t.pageLink).where(inArray(t.pageLink.fromPage, c)),
      db.delete(t.viewOwner).where(inArray(t.viewOwner.collectionId, c)),
      db.delete(t.pageAccess).where(inArray(t.pageAccess.pageId, c)),
      db.delete(t.pageGrant).where(inArray(t.pageGrant.pageId, c)),
      db.delete(t.shareLink).where(inArray(t.shareLink.pageId, c)),
      db.delete(t.page).where(inArray(t.page.id, c)),
    ])
  }
}

/** Permanently remove a trash entry. */
export async function purgePage(db: DB, id: string, by: By) {
  const { root, ids } = await trashRoot(db, id)
  await purgeRows(db, ids)
  await logAction(db, 'purge', root, by, { pages: ids.length })
  await bumpEpoch(db, root.workspaceId)
  // It left its parent's children when it was deleted.
  notifyChange({ type: 'tree', pageId: id, move: {} })
  return { purged: ids }
}

/**
 * Delete a page nobody has touched since it was created, for good and without a trace in the log. Does nothing
 * and returns false for any other page: the caller moves that one to the trash.
 */
export async function discardIfBlank(db: DB, id: string): Promise<boolean> {
  const blank = and(eq(t.page.id, id), isBlank)
  const [page] = await db.select({ id: t.page.id, parentId: t.page.parentId, workspaceId: t.page.workspaceId, createdAt: t.page.createdAt, memberAccess: t.page.memberAccess, isPublic: t.page.isPublic }).from(t.page).where(blank)
  if (!page || !await bodyUntouched(id)) return false
  // Purging takes the page's access along.
  const seen = await seenBy(db, page, true)
  // Judged again in the statement that closes the page to further saves: one may have landed since.
  const [closed] = await db.update(t.page).set({ deletedAt: Date.now() }).where(blank).returning({ id: t.page.id })
  if (!closed) return false
  await purgeRows(db, [id])
  await db.delete(t.log).where(and(eq(t.log.workspaceId, page.workspaceId), gte(t.log.at, page.createdAt), eq(t.log.pageId, id)))
  await bumpEpoch(db, page.workspaceId)
  notifyChange({ type: 'tree', pageId: id, move: { from: page.parentId }, below: 0, seen })
  return true
}
