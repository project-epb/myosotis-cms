import { eq } from 'drizzle-orm'
import { composes, expandTree, type IncludeLoader, type Node } from '@/shared/include'
import { parseMd } from '@/shared/markdown'
import type { DB } from '../db'
import * as t from '../db/schema'
import { permitted, resolvePageRef, type Reader } from './access'
import { loadPage } from './pages'
import { contentModelOf } from '@/shared/model'

/**
 * Reads included pages for `reader`. A share link's token covers only its root page, so callers pass the
 * reader without `force`: an included page must be visible to that reader in its own right.
 */
export function includeLoader(db: DB, reader: Reader): IncludeLoader {
  return async ref => {
    const id = await resolvePageRef(db, reader.workspaceId, ref)
    if (!id) return { error: `找不到引用的页面「${ref}」` }
    const [p] = await db.select({ kind: t.page.kind, workspaceId: t.page.workspaceId, deletedAt: t.page.deletedAt }).from(t.page).where(eq(t.page.id, id))
    if (!p || p.deletedAt || p.workspaceId !== reader.workspaceId || !(await permitted(db, reader, [id])).has(id)) return { error: '嵌入的页面不存在或无权查看' }
    if (p.kind === 'collection') return { error: '不能嵌入集合，请改用 ::view 嵌入它的视图' }
    const { slots } = await loadPage(db, id)
    return { id, model: contentModelOf(slots.props), body: slots.main ?? '' }
  }
}

/** A Markdown body parsed, with its includes expanded unless `expand` is false. */
export async function composedTree(db: DB, reader: Reader, pageId: string, body: string, expand = true, markers = false): Promise<Node> {
  const tree = parseMd(body)
  if (!expand || !composes(body)) return tree
  return expandTree(tree, { root: pageId, load: includeLoader(db, reader), markers })
}
