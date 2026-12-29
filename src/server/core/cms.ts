import { pageStylesQuery } from './styles'
import { composes } from '@/shared/include'
import { mentionedIds, plainMentions } from '@/shared/mentions'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { chunk, type DB } from '../db'
import * as t from '../db/schema'
import { HttpError, backlinks, getCollectionSchema, loadPage, pageTitles, parentCollection } from './pages'
import { VIEW, accessWhere, permitted, type Reader } from './access'
import { search } from './search'
import { findViewCollection, queryRows } from './collections'
import { pageCards } from './page-text'
import { extractRefs, mentionIconOf, renderHtml, type MentionIcon, type Node, type RenderResolver } from '@/shared/markdown'
import { canvasLook, canvasRefs, parseCanvas, toCanvasFile, type Canvas, type CanvasLook } from '@/shared/canvas'
import { canvasHtml, esc } from './canvas'
import { composedNotes, composedSlides, composedTree } from './compose'
import { deckHtml, slideHtml } from '@/shared/slide-render'
import { isHidden, parseDeck, readersSource } from '@/shared/slides'
import type { PageMeta } from '@/shared/page-meta'
import type { EmojiStyle } from '@/shared/emoji-style'
import { fileIdOf } from '@/shared/file-ref'
import { cutOf, cutStyle } from '@/shared/icon-cut'
import { compileCss, styleText } from '@/shared/css'
import { columnsOf } from '@/shared/view'
import { SYS, contentModelOf, listOf, COVER_FROM_BODY, COVER_FROM_PAGE, normalizeSlug, slugsOf, isImageRef, ownCoverPosition, refUrl, fileUrl, posterUrl, SYSTEM_FIELDS, type CollectionSchema, type PropertyDef, type Props, type ViewDef, type ViewFilter } from '@/shared/model'

// The read model for websites: what a reader (anonymous, or a token) may see inside one workspace.
// Internal properties never leave through here.

/** Titles of referenced pages, with the subset the reader may see. */
interface Lookup { titles: Awaited<ReturnType<typeof pageTitles>>, seen: Set<string>, workspaceId: string }

/** Pages by id, without the icons whose file is gone or is no picture: they count as having none. */
async function drawable<P extends { icon: string | null }>(db: DB, pages: Record<string, P>): Promise<Record<string, P>> {
  const files = new Map(Object.entries(pages).flatMap(([id, p]) => { const file = p.icon && fileIdOf(p.icon); return file ? [[id, file] as const] : [] }))
  if (!files.size) return pages
  const rows = await fileRows(db, [...files.values()])
  return Object.fromEntries(Object.entries(pages).map(([id, p]) => [id, files.has(id) && !rows.get(files.get(id)!)?.mime.startsWith('image/') ? { ...p, icon: null } : p]))
}

async function lookup(db: DB, r: Reader, ids: string[]): Promise<Lookup> {
  return { titles: await drawable(db, await pageTitles(db, ids)), seen: await permitted(db, r, ids), workspaceId: r.workspaceId }
}

/** A page reference the reader may follow, else null. */
function publicRef(id: string, l: Lookup) {
  const p = l.titles[id]
  return p && l.seen.has(id) ? { id: p.id, title: p.title, slug: p.slug } : null
}

function resolveProps(props: Props, schema: CollectionSchema | null, l: Lookup, origin: string, files: Map<string, typeof t.file.$inferSelect>) {
  const out: Record<string, unknown> = {}
  for (const def of schema?.properties ?? []) {
    if (def.internal) continue
    out[def.name] = resolveValue(def, props[def.id], l, origin, files)
  }
  return out
}

function resolveValue(def: PropertyDef, v: unknown, l: Lookup, origin: string, files: Map<string, typeof t.file.$inferSelect>) {
  if (v === undefined) return null
  switch (def.type) {
    case 'select': return def.options?.find(o => o.id === v)?.name ?? null
    case 'multi_select': return listOf(v).map(id => def.options?.find(o => o.id === id)?.name).filter(Boolean)
    case 'relation': return listOf(v).map(id => publicRef(id, l)).filter(Boolean)
    case 'files': return listOf(v).map(id => {
      const f = files.get(id)
      return f ? fileOut(f, origin) : null
    }).filter(Boolean)
    // Text keeps its `:page{#id}` mention tokens; the payload's refs.pages says what each one is.
    default: return v
  }
}

export async function fileRows(db: DB, ids: string[]) {
  const map = new Map<string, typeof t.file.$inferSelect>()
  for (const c of chunk([...new Set(ids)], 1)) for (const row of await db.select().from(t.file).where(inArray(t.file.id, c))) map.set(row.id, row)
  return map
}

/** Page ids whose titles a resolved prop value needs: relation targets and mentions inside text. */
function mentionIds(props: Props, schema: CollectionSchema | null) {
  return (schema?.properties ?? []).flatMap(p => p.type === 'text' && typeof props[p.id] === 'string' ? mentionedIds(props[p.id] as string) : [])
}

/**
 * refs.pages entries: what a mention may show. Pages the reader may not see carry no title, so nothing leaks;
 * pages of another workspace count as missing (links do not cross workspaces).
 */
function pageRefsOut(ids: string[], l: Lookup, origin: string) {
  return Object.fromEntries([...new Set(ids)].map(pid => {
    const p = l.titles[pid]
    if (!p || p.workspaceId !== l.workspaceId) return [pid, { missing: true }]
    if (!l.seen.has(pid)) return [pid, { hidden: true }]
    return [pid, { title: p.title, slug: p.slug, kind: p.kind, icon: iconOut(p.icon, origin) }]
  }))
}

function relationIds(props: Props, schema: CollectionSchema | null) {
  return (schema?.properties ?? []).flatMap(p => {
    if (p.type === 'relation') return listOf(props[p.id])
    if (p.type === 'text' && typeof props[p.id] === 'string') return mentionedIds(props[p.id] as string)
    return []
  })
}
function fileIds(props: Props, schema: CollectionSchema | null) {
  return (schema?.properties ?? []).filter(p => p.type === 'files').flatMap(p => listOf(props[p.id]))
}

const iconOf = (props: Props) => typeof props[SYS.icon] === 'string' ? props[SYS.icon] as string : null

/** sys.icon / sys.cover as the CMS exposes them: emoji text or an absolute image URL, which names the part an icon shows. */
async function media(db: DB, props: Props, origin: string) { return mediaOut(props, (await drawable(db, { it: { icon: iconOf(props) } })).it.icon, origin) }
function mediaOut(props: Props, icon: string | null, origin: string) {
  const cover = typeof props[SYS.cover] === 'string' ? props[SYS.cover] as string : ''
  const url = (v: string) => refUrl(v, id => fileUrl(id, undefined, origin))
  return {
    icon: !icon ? null : isImageRef(icon) ? { type: 'image' as const, url: url(icon) } : { type: 'emoji' as const, value: icon },
    cover: cover && isImageRef(cover) ? url(cover) : null,
    /** 0 = bottom of the image, 1 = top (Notion's convention); CSS object-position y = (1 - v) * 100%. */
    coverPosition: ownCoverPosition(props) ?? 0.5,
    description: typeof props[SYS.description] === 'string' && props[SYS.description] ? props[SYS.description] as string : null,
  }
}

const iconOut = (icon: string | null, origin: string) => icon ? refUrl(icon, id => fileUrl(id, undefined, origin)) : null

/** Property values without the ones left empty. */
export const filled = (properties: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(properties).filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && !v.length)))

/** What components know of a page (`useViewingPage`, `usePage`): properties left empty are left out, so defaults apply. */
export const pageMeta = (p: PageMeta & { refs: { pages: Record<string, { title?: string }> } }): PageMeta => ({
  id: p.id, title: p.title, slug: p.slug, icon: p.icon, cover: p.cover, description: p.description,
  kind: p.kind, contentModel: p.contentModel, createdAt: p.createdAt, updatedAt: p.updatedAt,
  // A component has no refs to look mentions up in, so text reads as text.
  properties: Object.fromEntries(Object.entries(filled(p.properties)).map(([k, v]) => [k, typeof v === 'string' ? plainMentions(v, id => p.refs.pages[id]?.title) : v])),
})

/** pageMeta() of page `id`. `force`: a share link opened it. */
export async function cmsMeta(db: DB, r: Reader, id: string, origin: string, force = false) {
  const { page, slots } = await loadPage(db, id)
  if (page.deletedAt || page.workspaceId !== r.workspaceId || (!force && !(await permitted(db, r, [id])).has(id))) throw new HttpError(404, 'Not found')
  const col = await parentCollection(db, page)
  const schema = col ? await getCollectionSchema(db, col.id) : null
  const props = slots.props ?? {}
  const l = await lookup(db, r, relationIds(props, schema))
  const properties = resolveProps(props, schema, l, origin, await fileRows(db, fileIds(props, schema)))
  return pageMeta({ id, title: page.title, slug: page.slug, kind: page.kind, contentModel: contentModelOf(props), createdAt: page.createdAt, updatedAt: page.updatedAt, ...await media(db, props, origin), properties, refs: { pages: pageRefsOut(mentionIds(props, schema), l, origin) } })
}

/** Root → parent chain for breadcrumbs. Ancestors the reader may not see are flagged without title. */
async function ancestors(db: DB, r: Reader, parentId: string | null, origin: string) {
  const chain: { id: string, title: string, slug: string | null, kind: string, icon: string | null }[] = []
  for (let id = parentId; id;) {
    const [p] = await db.select({ id: t.page.id, parentId: t.page.parentId, title: t.page.title, slug: t.page.slug, kind: t.page.kind, icon: t.page.icon })
      .from(t.page).where(eq(t.page.id, id))
    if (!p) break
    chain.unshift(p)
    id = p.parentId
  }
  const seen = await permitted(db, r, chain.map(p => p.id)), icons = await drawable(db, Object.fromEntries(chain.map(p => [p.id, p])))
  return chain.map(p => seen.has(p.id) ? { id: p.id, title: p.title, slug: p.slug, kind: p.kind, icon: iconOut(icons[p.id].icon, origin) } : { id: p.id, hidden: true as const })
}

export interface CmsPageOptions {
  /** Also return the body rendered to sanitized HTML (links as myo:page/<id>). */
  html?: boolean
  /** Also return the parsed body (mdast with directive nodes, positions stripped). */
  ast?: boolean
  /** Render a page the reader may not see (share links); what it links to still follows the reader. */
  force?: boolean
  /** Put the target's icon before page mentions in `html` (public and shared pages; the CMS API never does). */
  mentionIcons?: boolean
  /** How the emoji among those icons, and on the page cards of a canvas, are drawn. */
  emojiStyle?: EmojiStyle
  /** Expand ::include, :param, :prop and ::slot in `html` and `ast` (default). False returns the body as written. */
  expand?: boolean
  /** Leave the page's own props and slot as markers for the component runtime (a Markdown page imported into TSX). */
  markers?: boolean
  /** Leave out included style pages: they are switched off for this instance (see stylesOn). */
  noStyles?: boolean
  /** Where the slice of `children` starts (default 0). */
  childrenOffset?: number
  /** Give each style page compiled as well, for a site to use as it is. */
  scopedStyles?: boolean
  /** Draw a canvas in `html` (the public site) instead of giving its `.canvas` document as a code block. */
  drawCanvas?: boolean
}

/** An icon's picture in a box of class `box`, or the part of it that its address names. */
export function iconImg(url: string, box: string) {
  const cut = cutOf(url)
  return cut ? `<span class="${box} icon-cut"><img src="${esc(url)}" alt="" style="${cutStyle(cut)}"></span>` : `<img class="${box}" src="${esc(url)}" alt="">`
}
const iconHtml = (icon: MentionIcon) => 'image' in icon ? iconImg(icon.image, 'mention-icon')
  : 'emoji' in icon ? `<span class="mention-icon">${esc(icon.emoji)}</span>` : `<span class="mention-icon mention-glyph-${icon.glyph}"></span>`

async function drawCanvas(db: DB, r: Reader, canvas: Canvas, look: CanvasLook, notes: Map<string, Node>, l: Lookup, resolver: RenderResolver, views: Map<string, { collection: string, title: string, name: string }>, files: Map<string, typeof t.file.$inferSelect>, origin: string, style?: EmojiStyle) {
  const cards = await pageCards(db, r, canvasRefs(canvas).pages)
  return canvasHtml(canvas, look, {
    note: id => renderHtml(notes.get(id)!, resolver),
    page: id => {
      const ref = publicRef(id, l), card = cards[id]
      if (!ref || !card) return null
      return { title: ref.title, icon: iconHtml(mentionIconOf(l.titles[id], (fid, w) => fileUrl(fid, w, origin), style, origin)), image: card.image && refUrl(card.image, fid => fileUrl(fid, 800, origin)), imagePosition: card.imagePosition, face: card.face, text: card.text }
    },
    view: id => views.get(id) ?? null,
    file: id => files.get(id) ?? null,
  })
}

/** mdast without source positions: smaller, and nothing a renderer needs. */
function stripPositions(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(stripPositions)
  if (!node || typeof node !== 'object') return node
  return Object.fromEntries(Object.entries(node).filter(([k]) => k !== 'position').map(([k, v]) => [k, stripPositions(v)]))
}

const fileOut = (f: typeof t.file.$inferSelect, origin: string) => ({
  id: f.id, url: fileUrl(f.id, undefined, origin), name: f.name, mime: f.mime, size: f.size,
  ...(f.width ? { width: f.width, height: f.height } : {}),
  ...(f.face ? { face: f.face } : {}),
  ...(f.poster ? { poster: posterUrl(f.id, origin) } : {}),
})

/** Style page `s` confined to the elements naming it in `data-myo-css`, as the text of a <style>; nothing for one that does not parse. */
function scoped(s: { id: string, css: string }, origin: string) {
  const out = compileCss(s.css, { page: s.id, unlayered: true }, origin)
  return 'css' in out ? { scoped: styleText(out.css) } : {}
}

/**
 * A public page. The body comes as markdown plus `refs`, everything it points at (pages, files, views),
 * so a site can render it its own way; `html` and `ast` are opt-in.
 */
export async function cmsPage(db: DB, r: Reader, id: string, origin: string, opts: CmsPageOptions = {}) {
  const loaded = await loadPage(db, id)
  if (loaded.page.deletedAt || loaded.page.workspaceId !== r.workspaceId) throw new HttpError(404, 'Not found')
  if (!opts.force && !(await permitted(db, r, [id])).has(id)) throw new HttpError(404, 'Not found')
  const col = await parentCollection(db, loaded.page)
  const schema = col ? await getCollectionSchema(db, col.id) : null
  const props = loaded.slots.props ?? {}
  const body = loaded.slots.main ?? ''
  const model = contentModelOf(props)
  const styles = new Map<string, string>()
  // Known before the body is composed: a related page the reader may not see must not leave its id in the tree.
  const related = (model === 'markdown' || model === 'canvas' || model === 'slides') && composes(body) ? (schema?.properties ?? []).filter(p => p.type === 'relation').flatMap(p => listOf(props[p.id])) : []
  const readable = related.length ? await permitted(db, r, related) : new Set<string>()
  const canvas = model === 'canvas' ? parseCanvas(body) : null
  const noted = canvas?.nodes.flatMap(n => n.type === 'text' ? [n] : []) ?? []
  const noteTrees = await composedNotes(db, r, id, noted.map(n => n.text), !!opts.drawCanvas, styles, { schema, props, readable })
  const doc = canvas && toCanvasFile(canvas)
  const deck = model === 'slides' ? parseDeck(body) : null
  // One left out of the show is left out here too.
  const slides = deck && (await composedSlides(db, r, id, deck, styles, { schema, props, readable })).filter(s => !isHidden(s.slide))
  // A TSX page renders as its own component, a style page as its source, a canvas as its document: none of the bodies is Markdown.
  const tree = model === 'tsx'
    ? { type: 'root', children: [{ type: 'containerDirective', name: 'component', attributes: { id, props: '{}' }, children: [] }] }
    : model === 'css' ? { type: 'root', children: [{ type: 'code', lang: 'css', value: body }] }
    : doc ? { type: 'root', children: [{ type: 'code', lang: 'json', value: doc }] }
    : slides ? { type: 'root', children: slides.map(s => s.tree) }
    : await composedTree(db, r, id, body, opts.expand !== false, opts.markers, styles, { schema, props, readable })
  const inBody = extractRefs(canvas ? { type: 'root', children: noteTrees } : tree), onCanvas = canvas ? canvasRefs(canvas) : { pages: [], views: [], files: [] }
  const both = (k: 'pages' | 'views' | 'files') => [...new Set([...onCanvas[k], ...inBody[k]])]
  const refs = { pages: both('pages'), views: both('views'), files: both('files') }
  const l = await lookup(db, r, [...refs.pages, ...relationIds(props, schema)])
  const mediaIds = [SYS.icon, SYS.cover].map(k => props[k]).map(v => typeof v === 'string' ? fileIdOf(v) : null).filter(v => v !== null)
  const files = await fileRows(db, [...fileIds(props, schema), ...refs.files, ...mediaIds])
  const resolver: RenderResolver = {
    page: pid => {
      const ref = publicRef(pid, l)
      if (!ref) return l.titles[pid]?.workspaceId === r.workspaceId ? 'hidden' : null
      return { title: ref.title, href: `myo:page/${ref.id}`, icon: opts.mentionIcons ? mentionIconOf(l.titles[pid], (fid, w) => fileUrl(fid, w, origin), opts.emojiStyle, origin) : undefined }
    },
    file: (fid, w) => fileUrl(fid, w, origin),
    image: fid => { const f = files.get(fid); return f ? { width: f.width ?? 0, height: f.height ?? 0, mime: f.mime } : null },
    poster: fid => files.get(fid)?.poster ? posterUrl(fid, origin) : null,
  }
  // Pages the body and text properties mention.
  const pageRefs = pageRefsOut([...refs.pages, ...mentionIds(props, schema)], l, origin)
  const viewRefs: Record<string, unknown> = {}, viewCards = new Map<string, { collection: string, title: string, name: string }>()
  for (const viewId of refs.views) {
    const colId = await findViewCollection(db, viewId)
    const col = colId ? await loadPage(db, colId) : null
    if (!col || !(await permitted(db, r, [col.page.id])).has(col.page.id)) { viewRefs[viewId] = { hidden: true }; continue }
    const v = col.slots.views?.find(x => x.id === viewId)
    const colSchema = col.slots.schema ?? { properties: [] }
    if (v) viewCards.set(viewId, { collection: col.page.id, title: col.page.title, name: v.name })
    viewRefs[viewId] = { collection: colId, name: v?.name, type: v?.type, cover: viewCover(v?.cover, colSchema), columns: v ? columnNames(v, colSchema) : [] }
  }
  const html = !opts.html ? undefined
    : deck && slides ? deckHtml(deck, slides, styles.keys(), resolver)
    : canvas && opts.drawCanvas ? await drawCanvas(db, r, canvas, canvasLook(props[SYS.canvas]), new Map(noted.map((n, i) => [n.id, noteTrees[i]])), l, resolver, viewCards, files, origin, opts.emojiStyle)
    : renderHtml(tree, resolver)
  // Markers: this body goes into a component, and only what it includes itself goes along.
  const set = opts.noStyles || opts.markers ? [] : await pageStylesQuery(db, id)
  const sheets = opts.noStyles ? [] : [
    ...set.map(s => ({ id: s.id, css: s.css, via: s.from === id ? 'page' as const : 'inherited' as const })),
    ...[...styles].map(([sid, css]) => ({ id: sid, css, via: 'include' as const })),
  ]
  // One slice of children; `pages/:id/children` pages through the rest.
  const kids = await cmsChildren(db, r, id, { limit: CMS_PAGE, offset: opts.childrenOffset ?? 0 })
  const all = await backlinks(db, id)
  const back = { links: all.links.filter(x => !x.internal), relations: all.relations.filter(x => !x.internal) }
  const bl = await lookup(db, r, [...back.links.map(x => x.id), ...back.relations.flatMap(x => x.pages.map(p => p.id))])
  return {
    id, kind: loaded.page.kind, title: loaded.page.title, slug: loaded.page.slug, slugs: slugsOf(props), ...await media(db, props, origin),
    parent: loaded.page.parentId, ancestors: await ancestors(db, r, loaded.page.parentId, origin), collection: col?.id ?? null,
    createdAt: loaded.page.createdAt, updatedAt: loaded.page.updatedAt,
    properties: resolveProps(props, schema, l, origin, files),
    contentModel: model,
    // A canvas reads as a code block wherever its body is taken for Markdown. No line of the document starts with a fence.
    // Neither notes nor slides left out: this is for readers. Editors get the whole source from /api/v1.
    markdown: doc ? `\`\`\`json\n${doc}\n\`\`\`\n` : deck ? readersSource(body) : body,
    ...(slides ? { slides: slides.map(s => ({ layout: s.layout, settings: s.slide.data, html: slideHtml(s, resolver) })) } : {}),
    refs: { pages: pageRefs, files: Object.fromEntries([...files].filter(([fid]) => refs.files.includes(fid) || mediaIds.includes(fid)).map(([fid, f]) => [fid, fileOut(f, origin)])), views: viewRefs },
    // Style pages in effect, later ones winning: as written, and confined to the elements naming them in `data-myo-css`.
    ...(sheets.length ? { styles: opts.scopedStyles ? sheets.map(s => ({ ...s, ...scoped(s, origin) })) : sheets } : {}),
    ...(html !== undefined ? { html } : {}),
    ...(opts.ast ? { ast: stripPositions(tree) } : {}),
    children: kids.children, childrenTotal: kids.total,
    backlinks: back.links.map(x => publicRef(x.id, bl)).filter(Boolean),
    referencedBy: back.relations.map(x => ({
      collection: x.collectionId, property: x.propertyName,
      pages: x.pages.map(p => publicRef(p.id, bl)).filter(Boolean),
    })).filter(x => x.pages.length),
  }
}

/**
 * Resolve an address inside a workspace. `redirect` is true when the slug is an alias: the site should
 * 301 to the canonical slug.
 */
export async function cmsSlug(db: DB, r: Reader, raw: string) {
  const slug = normalizeSlug(raw)
  const [hit] = await db.select({ pageId: t.pageSlug.pageId, position: t.pageSlug.position }).from(t.pageSlug)
    .innerJoin(t.page, eq(t.page.id, t.pageSlug.pageId))
    .where(and(eq(t.pageSlug.workspaceId, r.workspaceId), eq(t.pageSlug.slug, slug), isNull(t.page.deletedAt), accessWhere(r, VIEW, 'page', true)))
  if (!hit) throw new HttpError(404, 'Not found')
  const [page] = await db.select({ slug: t.page.slug }).from(t.page).where(eq(t.page.id, hit.pageId))
  return { id: hit.pageId, slug: page.slug, redirect: hit.position > 0 }
}

/** What a view shows, by name. */
const columnNames = (v: ViewDef, schema: CollectionSchema) => columnsOf(v, schema).filter(p => !p.internal).map(p => p.term ?? p.name)

/** Gallery cover source as the CMS names it: the page cover (else `bodyImage`), `bodyImage`, or a files property. */
function viewCover(cover: string | undefined, schema: CollectionSchema) {
  if (!cover) return null
  if (cover === COVER_FROM_PAGE) return { from: 'page' as const }
  if (cover === COVER_FROM_BODY) return { from: 'body' as const }
  const p = schema.properties.find(x => x.id === cover)
  return p && !p.internal ? { from: 'property' as const, property: p.name } : null
}

export interface Paging { limit: number, offset: number }
/** Default and largest slice of every CMS list. */
export const CMS_PAGE = 100
export const CMS_MAX = 500

/**
 * A collection's rows, one slice plus `total`. With `viewId`, that view's filters and sorts apply and `view`
 * describes it; filters, sorts and the slice are applied in SQL.
 */
/**
 * Extra conditions from a component's query (`myo:query`): filters add to the view's, sorts replace them.
 * Properties are named as readers see them; `title` and the terms of SYSTEM_FIELDS name the page's own.
 */
export interface ExtraCriteria { where: [string, string, unknown?][], sort: [string, string][] }

const FILTER_OPS = new Set(['is', 'is_not', 'contains', 'empty', 'not_empty', 'gt', 'lt'])
function propertyIdOf(schema: CollectionSchema, name: string) {
  if (name === 'title' || name === '标题') return SYS.title
  const own = SYSTEM_FIELDS.find(f => f.term === name)
  if (own) return own.id
  const p = schema.properties.find(p => !p.internal && (p.name === name || p.id === name))
  if (!p) throw new HttpError(400, `集合没有属性「${name}」`)
  return p.id
}
export function criteriaOf(schema: CollectionSchema, extra: ExtraCriteria) {
  if (extra.where.length > 8 || extra.sort.length > 4) throw new HttpError(400, '最多 8 个筛选条件、4 个排序')
  const filters = extra.where.map(([name, op, value]) => {
    if (!FILTER_OPS.has(op)) throw new HttpError(400, `不支持的筛选运算符「${op}」`)
    if (name === 'created' || name === 'updated') throw new HttpError(400, '创建和更新时间只能用于排序')
    const property = propertyIdOf(schema, name)
    // Select values are stored as option ids; authors write the option names they see.
    const def = schema.properties.find(p => p.id === property)
    // A relation filter would tell a reader whether a row points at a page they may not see.
    if (def?.type === 'relation') throw new HttpError(400, '不能按关联属性筛选')
    const stored = (v: unknown) => (op === 'is' || op === 'is_not') && def?.options?.find(o => o.name === v)?.id || v
    return { property, op: op as ViewFilter['op'], value: Array.isArray(value) ? value.map(stored) : stored(value) }
  })
  const sorts = extra.sort.map(([name, dir]) => ({ property: propertyIdOf(schema, name), direction: dir === 'desc' ? 'desc' as const : 'asc' as const }))
  return { filters, sorts }
}

export async function cmsCollection(db: DB, r: Reader, id: string, origin: string, viewId: string | undefined, paging: Paging, extra?: ExtraCriteria) {
  const loaded = await loadPage(db, id)
  if (loaded.page.kind !== 'collection' || loaded.page.deletedAt || !(await permitted(db, r, [id])).has(id)) throw new HttpError(404, 'Not found')
  const schema = loaded.slots.schema ?? { properties: [] }
  const view = viewId ? loaded.slots.views?.find(v => v.id === viewId) : undefined
  if (viewId && !view) throw new HttpError(404, 'View not found')
  const more = extra ? criteriaOf(schema, extra) : { filters: [], sorts: [] }
  const { rows, total } = await queryRows(db, id, schema, {
    reader: r, filters: [...view?.filters ?? [], ...more.filters], sorts: more.sorts.length ? more.sorts : view?.sorts, ...paging,
  })
  const icons = await drawable(db, Object.fromEntries(rows.map(x => [x.id, { icon: iconOf(x.props) }])))
  const l = await lookup(db, r, rows.flatMap(x => [...relationIds(x.props, schema), ...mentionIds(x.props, schema)]))
  const files = await fileRows(db, rows.flatMap(x => [...fileIds(x.props, schema), ...(x.coverFile ? [x.coverFile] : [])]))
  return {
    id, title: loaded.page.title, slug: loaded.page.slug, ...await media(db, loaded.slots.props ?? {}, origin),
    properties: schema.properties.filter(p => !p.internal).map(p => ({ name: p.name, type: p.type, ...(p.options ? { options: p.options.map(o => ({ name: o.name, color: o.color })) } : {}) })),
    views: (loaded.slots.views ?? []).map(v => ({ id: v.id, name: v.name, type: v.type })),
    ...(view ? { view: { id: view.id, name: view.name, type: view.type, cover: viewCover(view.cover, schema), columns: columnNames(view, schema) } } : {}),
    total,
    pages: rows.map(x => ({
      id: x.id, title: x.title, slug: x.slug, createdAt: x.createdAt, updatedAt: x.updatedAt, images: x.images, ...mediaOut(x.props, icons[x.id].icon, origin),
      bodyImage: !x.coverFile ? null : files.get(x.coverFile)?.poster ? posterUrl(x.coverFile, origin) : fileUrl(x.coverFile, undefined, origin),
      properties: resolveProps(x.props, schema, l, origin, files),
    })),
    refs: { pages: pageRefsOut(rows.flatMap(x => mentionIds(x.props, schema)), l, origin) },
  }
}

export const CMS_SYS = SYS

/** Full-text search inside one workspace, limited to what the reader may see. */
export async function cmsSearch(db: DB, r: Reader, q: string, limit = 20, offset = 0) {
  const res = await search(db, r, q, { limit, offset, site: true })
  return { total: res.total, hits: res.hits.map(h => ({ id: h.id, title: h.title, slug: h.slug, kind: h.kind, snippet: h.snippet })) }
}

/**
 * The pages of a workspace the reader may see (a token connected to a page: that page's subtree), oldest first,
 * one slice at a time: for sitemaps, indexes, syncing. Ordered by id, not tree order, so the slice comes from the
 * index instead of a walk of the whole workspace; `parentId` rebuilds the tree.
 */
export async function cmsPages(db: DB, r: Reader, paging: Paging) {
  const where = sql`p.deleted_at is null and ${accessWhere(r, VIEW, 'p')}`
  const rows = await db.all<{ id: string, parentId: string | null, title: string, slug: string | null, kind: string, updatedAt: number, description: string | null }>(sql`
    select p.id, p.parent_id as parentId, p.title, p.slug, p.kind, p.updated_at as updatedAt, d.value_text as description
    from page p left join prop_value d on d.page_id = p.id and d.property_id = ${SYS.description}
    where ${where} order by p.id limit ${paging.limit} offset ${paging.offset}`)
  const total = rows.length < paging.limit && (rows.length || !paging.offset) ? paging.offset + rows.length
    : (await db.all<{ n: number }>(sql`select count(*) as n from page p where ${where}`))[0].n
  return { total, pages: rows.map(x => ({ ...x, description: x.description || null })) }
}

/**
 * A page's children the reader may see, in sort order, one slice at a time. Whether they may see the page itself is
 * the caller's to check: a share link opens a page its reader has no access to.
 */
export async function cmsChildren(db: DB, r: Reader, id: string, paging: Paging) {
  const where = and(eq(t.page.parentId, id), isNull(t.page.deletedAt), accessWhere(r, VIEW, 'page', { childrenOf: id }))
  const children = await db.select({ id: t.page.id, title: t.page.title, slug: t.page.slug, kind: t.page.kind })
    .from(t.page).where(where).orderBy(t.page.sortKey).limit(paging.limit).offset(paging.offset)
  const total = children.length < paging.limit && (children.length || !paging.offset) ? paging.offset + children.length
    : (await db.select({ n: sql<number>`count(*)` }).from(t.page).where(where))[0].n
  return { total, children }
}
