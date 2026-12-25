import { eq } from 'drizzle-orm'
import { composes, expandTree, type IncludeLoader, type Node } from '@/shared/include'
import { parseMd } from '@/shared/markdown'
import type { PageProperties } from '@/shared/page-properties'
import type { DB } from '../db'
import * as t from '../db/schema'
import { permitted, type Reader } from './access'
import { loadPage } from './pages'
import { contentModelOf } from '@/shared/model'

/**
 * Reads included pages for `reader`. A share link's token covers only its root page, so callers pass the
 * reader without `force`: an included page must be visible to that reader in its own right.
 */
export function includeLoader(db: DB, reader: Reader): IncludeLoader {
  return async id => {
    const [p] = await db.select({ kind: t.page.kind, workspaceId: t.page.workspaceId, deletedAt: t.page.deletedAt }).from(t.page).where(eq(t.page.id, id))
    if (!p || p.deletedAt || p.workspaceId !== reader.workspaceId || !(await permitted(db, reader, [id])).has(id)) return { error: '嵌入的页面不存在或无权查看' }
    if (p.kind === 'collection') return { error: '不能嵌入集合，请改用 ::view 嵌入它的视图' }
    const { slots } = await loadPage(db, id)
    return { model: contentModelOf(slots.props), body: slots.main ?? '' }
  }
}

/** A Markdown body parsed, with its includes expanded unless `expand` is false. `properties` are the page's own, for `:prop`. */
export async function composedTree(db: DB, reader: Reader, pageId: string, body: string, expand = true, markers = false, styles?: Map<string, string>, properties?: PageProperties): Promise<Node> {
  const tree = parseMd(body)
  if (!expand || !composes(body)) return tree
  return expandTree(tree, { root: pageId, load: includeLoader(db, reader), markers, styles, properties })
}

/** A canvas's notes parsed, each a tree of its own, with their includes expanded like a body's; the limits are the page's, shared by all notes. */
export async function composedNotes(db: DB, reader: Reader, pageId: string, notes: string[], expand: boolean, styles: Map<string, string>, properties: PageProperties): Promise<Node[]> {
  const root: Node = { type: 'root', children: notes.map(parseMd) }
  if (!expand || !notes.some(composes)) return root.children!
  return (await expandTree(root, { root: pageId, load: includeLoader(db, reader), styles, properties })).children!
}
