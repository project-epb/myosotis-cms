import { and, eq, isNull } from 'drizzle-orm'
import { composes, expandTree, type IncludeLoader, type Node } from '@/shared/include'
import { parseMd } from '@/shared/markdown'
import type { PageProperties } from '@/shared/page-properties'
import type { DB } from '../db'
import * as t from '../db/schema'
import { VIEW, accessWhere, permitted, type Reader } from './access'
import { loadPage } from './pages'
import { contentModelOf } from '@/shared/model'
import { composeSlides, layoutOf, themeOf, type ComposedSlide, type SlideTheme } from '@/shared/slide-render'
import type { Deck } from '@/shared/slides'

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

const MAX_THEME_PAGES = 200

/** The pages of a deck's theme it uses: the layouts it names, and every style page. None when `reader` may not see the theme. */
export async function themePages(db: DB, reader: Reader, deck: Deck) {
  const id = themeOf(deck)
  if (!id || !(await permitted(db, reader, [id])).has(id)) return []
  const [theme] = await db.select({ workspaceId: t.page.workspaceId, deletedAt: t.page.deletedAt }).from(t.page).where(eq(t.page.id, id))
  if (!theme || theme.deletedAt || theme.workspaceId !== reader.workspaceId) return []
  const names = new Set(deck.slides.map(layoutOf))
  const kids = await db.select({ id: t.page.id, title: t.page.title, model: t.page.contentModel }).from(t.page)
    .where(and(eq(t.page.parentId, id), eq(t.page.kind, 'page'), isNull(t.page.deletedAt), accessWhere(reader, VIEW, 'page', { childrenOf: id }))).orderBy(t.page.sortKey).limit(MAX_THEME_PAGES)
  return kids.filter(k => k.model === 'css' || ((k.model === 'markdown' || k.model === 'tsx') && names.has(k.title.trim())))
}

async function slideTheme(db: DB, reader: Reader, deck: Deck): Promise<SlideTheme> {
  const out: SlideTheme = { layouts: new Map(), styles: new Map() }
  const pages = await themePages(db, reader, deck)
  const bodies = await Promise.all(pages.map(async p => (await loadPage(db, p.id)).slots.main ?? ''))
  pages.forEach((p, i) => {
    const name = p.title.trim()
    if (p.model === 'css') out.styles.set(p.id, bodies[i])
    // Of two with one name, the first.
    else if ((p.model === 'markdown' || p.model === 'tsx') && !out.layouts.has(name)) out.layouts.set(name, { id: p.id, model: p.model, body: bodies[i] })
  })
  return out
}

/** A slides page laid out for `reader`. `styles` gets the theme's style pages, then those the slides include. */
export async function composedSlides(db: DB, reader: Reader, pageId: string, deck: Deck, styles: Map<string, string>, properties: PageProperties): Promise<ComposedSlide[]> {
  const theme = await slideTheme(db, reader, deck)
  for (const [id, css] of theme.styles) styles.set(id, css)
  return composeSlides(deck, { root: pageId, load: includeLoader(db, reader), theme, styles, properties })
}
