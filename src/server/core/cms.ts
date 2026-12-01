import { and, eq, isNull, sql } from 'drizzle-orm'
import type { DB } from '../db'
import * as t from '../db/schema'
import { HttpError, backlinks, getCollectionSchema, loadPage, pageTitles, parentCollection } from './pages'
import { VIEW, accessWhere, permitted, type Reader } from './access'
import { search } from './search'
import { collectionRows, countMembers, findViewCollection, type Row } from './collections'
import { applyView } from '@/shared/view'
import { extractRefs, mentionIconOf, parseMd, renderHtml } from '@/shared/markdown'
import { SYS, COVER_FROM_BODY, COVER_FROM_PAGE, TEXT_MENTION, normalizeSlug, slugsOf, isImageRef, refUrl, fileUrl, type CollectionSchema, type PropertyDef, type Props } from '@/shared/model'

// The read model for websites: what a reader (anonymous, or a token) may see inside one workspace.
// Internal properties never leave through here.

/** Titles of referenced pages, with the subset the reader may see. */
interface Lookup { titles: Awaited<ReturnType<typeof pageTitles>>, seen: Set<string>, workspaceId: string }

async function lookup(db: DB, r: Reader, ids: string[]): Promise<Lookup> {
  return { titles: await pageTitles(db, ids), seen: await permitted(db, r, ids), workspaceId: r.workspaceId }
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
    case 'multi_select': return ((v as string[]) ?? []).map(id => def.options?.find(o => o.id === id)?.name).filter(Boolean)
    case 'relation': return ((v as string[]) ?? []).map(id => publicRef(id, l)).filter(Boolean)
    case 'files': return ((v as string[]) ?? []).map(id => {
      const f = files.get(id)
      return f ? fileOut(f, origin) : null
    }).filter(Boolean)
    // Text keeps its `:page{#id}` mention tokens; the payload's refs.pages says what each one is.
    default: return v
  }
}

async function fileRows(db: DB, ids: string[]) {
  const map = new Map<string, typeof t.file.$inferSelect>()
  for (const id of new Set(ids)) {
    const [row] = await db.select().from(t.file).where(eq(t.file.id, id))
    if (row) map.set(id, row)
  }
  return map
}

/** Page ids whose titles a resolved prop value needs: relation targets and mentions inside text. */
function mentionIds(props: Props, schema: CollectionSchema | null) {
  return (schema?.properties ?? []).flatMap(p => p.type === 'text' && typeof props[p.id] === 'string' ? [...(props[p.id] as string).matchAll(TEXT_MENTION)].map(m => m[1]) : [])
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
    if (p.type === 'relation') return (props[p.id] as string[] | undefined) ?? []
    if (p.type === 'text' && typeof props[p.id] === 'string') return [...(props[p.id] as string).matchAll(TEXT_MENTION)].map(m => m[1])
    return []
  })
}
function fileIds(props: Props, schema: CollectionSchema | null) {
  return (schema?.properties ?? []).filter(p => p.type === 'files').flatMap(p => (props[p.id] as string[] | undefined) ?? [])
}

/** sys.icon / sys.cover as the CMS exposes them: emoji text or an absolute image URL. */
function media(props: Props, origin: string) {
  const icon = typeof props[SYS.icon] === 'string' ? props[SYS.icon] as string : ''
  const cover = typeof props[SYS.cover] === 'string' ? props[SYS.cover] as string : ''
  const url = (v: string) => refUrl(v, id => `${origin}/files/${id}`)
  return {
    icon: !icon ? null : isImageRef(icon) ? { type: 'image' as const, url: url(icon) } : { type: 'emoji' as const, value: icon },
    cover: cover && isImageRef(cover) ? url(cover) : null,
    /** 0 = bottom of the image, 1 = top (Notion's convention); CSS object-position y = (1 - v) * 100%. */
    coverPosition: typeof props['sys.cover_position'] === 'number' ? props['sys.cover_position'] as number : 0.5,
    description: typeof props[SYS.description] === 'string' && props[SYS.description] ? props[SYS.description] as string : null,
  }
}

const iconOut = (icon: string | null, origin: string) => !icon ? null : icon.startsWith('file:') ? `${origin}/files/${icon.slice(5)}` : icon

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
  const seen = await permitted(db, r, chain.map(p => p.id))
  return chain.map(p => seen.has(p.id) ? { id: p.id, title: p.title, slug: p.slug, kind: p.kind, icon: iconOut(p.icon, origin) } : { id: p.id, hidden: true as const })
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
}

/** mdast without source positions: smaller, and nothing a renderer needs. */
function stripPositions(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(stripPositions)
  if (!node || typeof node !== 'object') return node
  return Object.fromEntries(Object.entries(node).filter(([k]) => k !== 'position').map(([k, v]) => [k, stripPositions(v)]))
}

const fileOut = (f: typeof t.file.$inferSelect, origin: string) => ({
  id: f.id, url: `${origin}/files/${f.id}`, name: f.name, mime: f.mime, size: f.size,
  ...(f.width ? { width: f.width, height: f.height } : {}),
})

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
  const refs = extractRefs(body)
  const l = await lookup(db, r, [...refs.pages, ...relationIds(props, schema)])
  const mediaIds = [SYS.icon, SYS.cover].map(k => props[k]).filter((v): v is string => typeof v === 'string' && v.startsWith('file:')).map(v => v.slice(5))
  const files = await fileRows(db, [...fileIds(props, schema), ...refs.files, ...mediaIds])
  const html = opts.html ? renderHtml(body, {
    page: pid => {
      const ref = publicRef(pid, l)
      if (!ref) return l.titles[pid]?.workspaceId === r.workspaceId ? 'hidden' : null
      return { title: ref.title, href: `myo:page/${ref.id}`, icon: opts.mentionIcons ? mentionIconOf(l.titles[pid], fid => fileUrl(fid, 320, origin)) : undefined }
    },
    file: (fid, w) => fileUrl(fid, w, origin),
    image: fid => { const f = files.get(fid); return f ? { width: f.width ?? 0, height: f.height ?? 0, mime: f.mime } : null },
  }) : undefined
  // Pages the body and text properties mention.
  const pageRefs = pageRefsOut([...refs.pages, ...mentionIds(props, schema)], l, origin)
  const viewRefs: Record<string, unknown> = {}
  for (const m of body.matchAll(/::view\{#([^}\s]+)\}/g)) {
    const colId = await findViewCollection(db, m[1])
    const col = colId ? await loadPage(db, colId) : null
    if (!col || !(await permitted(db, r, [col.page.id])).has(col.page.id)) { viewRefs[m[1]] = { hidden: true }; continue }
    const v = col.slots.views?.find(x => x.id === m[1])
    const colSchema = col.slots.schema ?? { properties: [] }
    viewRefs[m[1]] = { collection: colId, name: v?.name, type: v?.type, cover: viewCover(v?.cover, colSchema), columns: (v?.columns ?? []).map(cid => colSchema.properties.find(p => p.id === cid)).filter(p => p && !p.internal).map(p => p!.name) }
  }
  const children = await db.select({ id: t.page.id, title: t.page.title, slug: t.page.slug, kind: t.page.kind })
    .from(t.page).where(and(eq(t.page.parentId, id), isNull(t.page.deletedAt), accessWhere(r, VIEW))).orderBy(t.page.sortKey)
  const back = await backlinks(db, id)
  const bl = await lookup(db, r, [...back.links.map(x => x.id), ...back.relations.flatMap(x => x.pages.map(p => p.id))])
  return {
    id, kind: loaded.page.kind, title: loaded.page.title, slug: loaded.page.slug, slugs: slugsOf(props), ...media(props, origin),
    parent: loaded.page.parentId, ancestors: await ancestors(db, r, loaded.page.parentId, origin), collection: col?.id ?? null,
    updatedAt: loaded.page.updatedAt,
    properties: resolveProps(props, schema, l, origin, files),
    markdown: body,
    refs: { pages: pageRefs, files: Object.fromEntries([...files].filter(([fid]) => refs.files.includes(fid) || mediaIds.includes(fid)).map(([fid, f]) => [fid, fileOut(f, origin)])), views: viewRefs },
    ...(html !== undefined ? { html } : {}),
    ...(opts.ast ? { ast: stripPositions(parseMd(body)) } : {}),
    children,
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
    .where(and(eq(t.pageSlug.workspaceId, r.workspaceId), eq(t.pageSlug.slug, slug), isNull(t.page.deletedAt), accessWhere(r, VIEW)))
  if (!hit) throw new HttpError(404, 'Not found')
  const [page] = await db.select({ slug: t.page.slug }).from(t.page).where(eq(t.page.id, hit.pageId))
  return { id: hit.pageId, slug: page.slug, redirect: hit.position > 0 }
}

/** Gallery cover source as the CMS names it: the page cover, the body's first image, or a files property. */
function viewCover(cover: string | undefined, schema: CollectionSchema) {
  if (!cover) return null
  if (cover === COVER_FROM_PAGE) return { from: 'page' as const }
  if (cover === COVER_FROM_BODY) return { from: 'body' as const }
  const p = schema.properties.find(x => x.id === cover)
  return p && !p.internal ? { from: 'property' as const, property: p.name } : null
}

export interface Paging { limit: number, offset: number }

/**
 * A collection's rows. With `viewId`, that view's filters and sorts apply and `view` describes it. With
 * `paging`, one slice plus `total`; without filters or sorts only that slice is read from the database.
 */
export async function cmsCollection(db: DB, r: Reader, id: string, origin: string, viewId?: string, paging?: Paging) {
  const loaded = await loadPage(db, id)
  if (loaded.page.kind !== 'collection' || loaded.page.deletedAt || !(await permitted(db, r, [id])).has(id)) throw new HttpError(404, 'Not found')
  const schema = loaded.slots.schema ?? { properties: [] }
  const view = viewId ? loaded.slots.views?.find(v => v.id === viewId) : undefined
  if (viewId && !view) throw new HttpError(404, 'View not found')
  const needsAll = !!view && (view.filters.length > 0 || view.sorts.length > 0)
  let rows: Row[], total: number
  if (paging && !needsAll) {
    rows = await collectionRows(db, id, { reader: r, page: paging })
    total = await countMembers(db, id, r)
  } else {
    const all = await collectionRows(db, id, { reader: r })
    const shown = view ? applyView(all, schema, view) : all
    total = shown.length
    rows = paging ? shown.slice(paging.offset, paging.offset + paging.limit) : shown
  }
  const l = await lookup(db, r, rows.flatMap(x => [...relationIds(x.props, schema), ...mentionIds(x.props, schema)]))
  const files = await fileRows(db, rows.flatMap(x => fileIds(x.props, schema)))
  return {
    id, title: loaded.page.title, slug: loaded.page.slug, ...media(loaded.slots.props ?? {}, origin),
    properties: schema.properties.filter(p => !p.internal).map(p => ({ name: p.name, type: p.type, ...(p.options ? { options: p.options.map(o => ({ name: o.name, color: o.color })) } : {}) })),
    views: (loaded.slots.views ?? []).map(v => ({ id: v.id, name: v.name, type: v.type })),
    ...(view ? { view: { id: view.id, name: view.name, type: view.type, cover: viewCover(view.cover, schema), columns: view.columns.map(cid => schema.properties.find(p => p.id === cid)).filter(p => p && !p.internal).map(p => p!.name) } } : {}),
    total,
    pages: rows.map(x => ({
      id: x.id, title: x.title, slug: x.slug, updatedAt: x.updatedAt, ...media(x.props, origin),
      bodyImage: x.coverFile ? `${origin}/files/${x.coverFile}` : null,
      properties: resolveProps(x.props, schema, l, origin, files),
    })),
    refs: { pages: pageRefsOut(rows.flatMap(x => mentionIds(x.props, schema)), l, origin) },
  }
}

export const CMS_SYS = SYS

/** Full-text search inside one workspace, limited to what the reader may see. */
export async function cmsSearch(db: DB, r: Reader, q: string, limit = 20, offset = 0) {
  const res = await search(db, r, q, { limit, offset })
  return { total: res.total, hits: res.hits.map(h => ({ id: h.id, title: h.title, slug: h.slug, kind: h.kind, snippet: h.snippet })) }
}

/**
 * Every page of a workspace the reader may see, in tree order: for sitemaps, indexes, random picks. With
 * `paging`, one slice of that list plus `total`. A token connected to a page lists that page's subtree.
 */
export async function cmsPages(db: DB, r: Reader, paging?: Paging) {
  type R = { id: string, parentId: string | null, title: string, slug: string | null, kind: string, updatedAt: number, sortKey: string, description: string | null, ok: number }
  // Hidden pages are walked too: a hidden parent may hold visible children.
  const rows = await db.all<R>(sql`
    select p.id, p.parent_id as parentId, p.title, p.slug, p.kind, p.updated_at as updatedAt, p.sort_key as sortKey,
      d.value_text as description, ${accessWhere(r, VIEW, 'p')} as ok
    from page p left join prop_value d on d.page_id = p.id and d.property_id = ${SYS.description}
    where p.workspace_id = ${r.workspaceId} and p.deleted_at is null
    order by p.sort_key`)
  const kids = new Map<string | null, R[]>()
  const ids = new Set(rows.map(x => x.id))
  // Top of the walk: the connected page, or the workspace's top-level pages.
  const top = (x: R) => r.scopePageId ? x.id === r.scopePageId : !x.parentId || !ids.has(x.parentId)
  for (const x of rows) kids.set(x.parentId, [...(kids.get(x.parentId) ?? []), x])
  const out: { id: string, parentId: string | null, title: string, slug: string | null, kind: string, description: string | null, updatedAt: number }[] = []
  const walk = (x: R) => {
    if (x.ok) out.push({ id: x.id, parentId: x.parentId, title: x.title, slug: x.slug, kind: x.kind, description: x.description || null, updatedAt: x.updatedAt })
    for (const k of kids.get(x.id) ?? []) walk(k)
  }
  for (const x of rows) if (top(x)) walk(x)
  return paging ? { total: out.length, pages: out.slice(paging.offset, paging.offset + paging.limit) } : { pages: out }
}
