import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { DB } from '../db'
import * as t from '../db/schema'
import { HttpError, backlinks, getCollectionSchema, loadPage, pageTitles, parentCollection, rootOf } from './pages'
import { search } from './search'
import { collectionRows, countMembers, findViewCollection, type Row } from './collections'
import { applyView } from '@/shared/view'
import { extractRefs, parseMd, renderHtml } from '@/shared/markdown'
import { SYS, COVER_FROM_BODY, COVER_FROM_PAGE, TEXT_MENTION, VISIBILITY, atLeast, type Visibility, normalizeSlug, slugsOf, isImageRef, refUrl, fileUrl, type CollectionSchema, type PropertyDef, type Props } from '@/shared/model'

// The public read model. Only public pages leave through here, and internal properties never do.

type Titles = Awaited<ReturnType<typeof pageTitles>>
const visibleAt = (floor: Visibility) => VISIBILITY.filter(v => atLeast(v, floor))

/** A page reference the reader may follow (visibility at or above `floor`), else null. */
function publicRef(id: string, titles: Titles, floor: Visibility) {
  const p = titles[id]
  return p && atLeast(p.visibility, floor) ? { id: p.id, title: p.title, slug: p.slug } : null
}

function resolveProps(props: Props, schema: CollectionSchema | null, titles: Titles, origin: string, files: Map<string, typeof t.file.$inferSelect>, floor: Visibility) {
  const out: Record<string, unknown> = {}
  for (const def of schema?.properties ?? []) {
    if (def.internal) continue
    out[def.name] = resolveValue(def, props[def.id], titles, origin, files, floor)
  }
  return out
}

function resolveValue(def: PropertyDef, v: unknown, titles: Titles, origin: string, files: Map<string, typeof t.file.$inferSelect>, floor: Visibility) {
  if (v === undefined) return null
  switch (def.type) {
    case 'select': return def.options?.find(o => o.id === v)?.name ?? null
    case 'multi_select': return ((v as string[]) ?? []).map(id => def.options?.find(o => o.id === id)?.name).filter(Boolean)
    case 'relation': return ((v as string[]) ?? []).map(id => publicRef(id, titles, floor)).filter(Boolean)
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

/** refs.pages entries: what a mention may show. Pages the reader may not see carry no title, so nothing leaks. */
function pageRefsOut(ids: string[], titles: Titles, origin: string, floor: Visibility) {
  return Object.fromEntries([...new Set(ids)].map(pid => {
    const p = titles[pid]
    if (!p) return [pid, { missing: true }]
    if (!atLeast(p.visibility, floor)) return [pid, { hidden: true }]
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
async function ancestors(db: DB, parentId: string | null, origin: string, floor: Visibility) {
  const out: ({ id: string, title: string, slug: string | null, kind: string, icon: string | null } | { id: string, hidden: true })[] = []
  for (let id = parentId; id;) {
    const [p] = await db.select({ id: t.page.id, parentId: t.page.parentId, title: t.page.title, slug: t.page.slug, kind: t.page.kind, icon: t.page.icon, visibility: t.page.visibility })
      .from(t.page).where(eq(t.page.id, id))
    if (!p) break
    out.unshift(atLeast(p.visibility, floor) ? { id: p.id, title: p.title, slug: p.slug, kind: p.kind, icon: iconOut(p.icon, origin) } : { id: p.id, hidden: true })
    id = p.parentId
  }
  return out
}

export interface CmsPageOptions {
  /** Also return the body rendered to sanitized HTML (links as sili:page/<id>). */
  html?: boolean
  /** Also return the parsed body (mdast with directive nodes, positions stripped). */
  ast?: boolean
  /** Render a page below the floor (share links); what it links to still follows the floor. */
  force?: boolean
  /** Lowest visibility the reader may see; anonymous and public_reader tokens get `public`. */
  floor?: Visibility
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
export async function cmsPage(db: DB, id: string, origin: string, opts: CmsPageOptions = {}) {
  const floor = opts.floor ?? 'public'
  const loaded = await loadPage(db, id)
  if ((!atLeast(loaded.page.visibility, floor) && !opts.force) || loaded.page.deletedAt) throw new HttpError(404, 'Not found')
  const col = await parentCollection(db, loaded.page)
  const schema = col ? await getCollectionSchema(db, col.id) : null
  const props = loaded.slots.props ?? {}
  const body = loaded.slots.main ?? ''
  const refs = extractRefs(body)
  const titles = await pageTitles(db, [...refs.pages, ...relationIds(props, schema)])
  const mediaIds = [SYS.icon, SYS.cover].map(k => props[k]).filter((v): v is string => typeof v === 'string' && v.startsWith('file:')).map(v => v.slice(5))
  const files = await fileRows(db, [...fileIds(props, schema), ...refs.files, ...mediaIds])
  const html = opts.html ? renderHtml(body, {
    page: pid => { const r = publicRef(pid, titles, floor); return r ? { title: r.title, href: `sili:page/${r.id}` } : titles[pid] ? 'hidden' : null },
    file: (fid, w) => fileUrl(fid, w, origin),
    image: fid => { const f = files.get(fid); return f ? { width: f.width ?? 0, height: f.height ?? 0, mime: f.mime } : null },
  }) : undefined
  // Pages the body and text properties mention.
  const pageRefs = pageRefsOut([...refs.pages, ...mentionIds(props, schema)], titles, origin, floor)
  const viewRefs: Record<string, unknown> = {}
  for (const m of body.matchAll(/::view\{#([^}\s]+)\}/g)) {
    const colId = await findViewCollection(db, m[1])
    const col = colId ? await loadPage(db, colId) : null
    if (!col || !atLeast(col.page.visibility, floor)) { viewRefs[m[1]] = { hidden: true }; continue }
    const v = col.slots.views?.find(x => x.id === m[1])
    const colSchema = col.slots.schema ?? { properties: [] }
    viewRefs[m[1]] = { collection: colId, name: v?.name, type: v?.type, cover: viewCover(v?.cover, colSchema), columns: (v?.columns ?? []).map(cid => colSchema.properties.find(p => p.id === cid)).filter(p => p && !p.internal).map(p => p!.name) }
  }
  const children = await db.select({ id: t.page.id, title: t.page.title, slug: t.page.slug, kind: t.page.kind })
    .from(t.page).where(and(eq(t.page.parentId, id), isNull(t.page.deletedAt), inArray(t.page.visibility, visibleAt(floor)))).orderBy(t.page.sortKey)
  const back = await backlinks(db, id)
  const backTitles = await pageTitles(db, [...back.links.map(l => l.id), ...back.relations.flatMap(r => r.pages.map(p => p.id))])
  return {
    id, kind: loaded.page.kind, title: loaded.page.title, slug: loaded.page.slug, slugs: slugsOf(props), ...media(props, origin),
    parent: loaded.page.parentId, ancestors: await ancestors(db, loaded.page.parentId, origin, floor), collection: col?.id ?? null,
    updatedAt: loaded.page.updatedAt,
    properties: resolveProps(props, schema, titles, origin, files, floor),
    markdown: body,
    refs: { pages: pageRefs, files: Object.fromEntries([...files].filter(([fid]) => refs.files.includes(fid) || mediaIds.includes(fid)).map(([fid, f]) => [fid, fileOut(f, origin)])), views: viewRefs },
    ...(html !== undefined ? { html } : {}),
    ...(opts.ast ? { ast: stripPositions(parseMd(body)) } : {}),
    children,
    backlinks: back.links.map(l => publicRef(l.id, backTitles, floor)).filter(Boolean),
    referencedBy: back.relations.map(r => ({
      collection: r.collectionId, property: r.propertyName,
      pages: r.pages.map(p => publicRef(p.id, backTitles, floor)).filter(Boolean),
    })).filter(r => r.pages.length),
  }
}

/**
 * Resolve an address inside a workspace. `redirect` is true when the slug is an alias: the site should
 * 301 to the canonical slug.
 */
export async function cmsSlug(db: DB, rootId: string, raw: string, floor: Visibility = 'public') {
  const slug = normalizeSlug(raw)
  const [hit] = await db.select({ pageId: t.pageSlug.pageId, position: t.pageSlug.position }).from(t.pageSlug)
    .innerJoin(t.page, eq(t.page.id, t.pageSlug.pageId))
    .where(and(eq(t.pageSlug.rootId, rootId), eq(t.pageSlug.slug, slug), isNull(t.page.deletedAt), inArray(t.page.visibility, visibleAt(floor))))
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
export async function cmsCollection(db: DB, id: string, origin: string, floor: Visibility = 'public', viewId?: string, paging?: Paging) {
  const loaded = await loadPage(db, id)
  if (loaded.page.kind !== 'collection' || !atLeast(loaded.page.visibility, floor) || loaded.page.deletedAt) throw new HttpError(404, 'Not found')
  const schema = loaded.slots.schema ?? { properties: [] }
  const view = viewId ? loaded.slots.views?.find(v => v.id === viewId) : undefined
  if (viewId && !view) throw new HttpError(404, 'View not found')
  const needsAll = !!view && (view.filters.length > 0 || view.sorts.length > 0)
  let rows: Row[], total: number
  if (paging && !needsAll) {
    rows = await collectionRows(db, id, { floor, page: paging })
    total = await countMembers(db, id, floor)
  } else {
    const all = await collectionRows(db, id, { floor })
    const shown = view ? applyView(all, schema, view) : all
    total = shown.length
    rows = paging ? shown.slice(paging.offset, paging.offset + paging.limit) : shown
  }
  const titles = await pageTitles(db, rows.flatMap(r => [...relationIds(r.props, schema), ...mentionIds(r.props, schema)]))
  const files = await fileRows(db, rows.flatMap(r => fileIds(r.props, schema)))
  return {
    id, title: loaded.page.title, slug: loaded.page.slug, ...media(loaded.slots.props ?? {}, origin),
    properties: schema.properties.filter(p => !p.internal).map(p => ({ name: p.name, type: p.type, ...(p.options ? { options: p.options.map(o => ({ name: o.name, color: o.color })) } : {}) })),
    views: (loaded.slots.views ?? []).map(v => ({ id: v.id, name: v.name, type: v.type })),
    ...(view ? { view: { id: view.id, name: view.name, type: view.type, cover: viewCover(view.cover, schema), columns: view.columns.map(cid => schema.properties.find(p => p.id === cid)).filter(p => p && !p.internal).map(p => p!.name) } } : {}),
    total,
    pages: rows.map(r => ({
      id: r.id, title: r.title, slug: r.slug, updatedAt: r.updatedAt, ...media(r.props, origin),
      bodyImage: r.coverFile ? `${origin}/files/${r.coverFile}` : null,
      properties: resolveProps(r.props, schema, titles, origin, files, floor),
    })),
    refs: { pages: pageRefsOut(rows.flatMap(r => mentionIds(r.props, schema)), titles, origin, floor) },
  }
}

export const CMS_SYS = SYS

/** Full-text search inside one workspace, limited to what the reader may see. */
export async function cmsSearch(db: DB, rootId: string, q: string, floor: Visibility = 'public', limit = 20, offset = 0) {
  const r = await search(db, q, { visibilities: visibleAt(floor), rootId, limit, offset })
  return { total: r.total, hits: r.hits.map(h => ({ id: h.id, title: h.title, slug: h.slug, kind: h.kind, snippet: h.snippet })) }
}

/**
 * Every page of a workspace the reader may see, in tree order: for sitemaps, indexes, random picks. With
 * `paging`, one slice of that list plus `total`.
 */
export async function cmsPages(db: DB, rootId: string, floor: Visibility = 'public', paging?: Paging) {
  // Only this workspace's subtree, walked down the parent index, with each description by primary key.
  // Hidden pages are walked too: a hidden parent may hold visible children.
  type R = { id: string, parentId: string | null, title: string, slug: string | null, kind: string, visibility: Visibility, updatedAt: number, sortKey: string, description: string | null }
  // The CTE carries every column it needs: joining back to page makes SQLite scan page's whole primary key.
  const rows = await db.all<R>(sql`
    with recursive sub(id, parentId, title, slug, kind, visibility, updatedAt, sortKey) as (
      select id, parent_id, title, slug, kind, visibility, updated_at, sort_key from page where id = ${rootId} and parent_id is null and deleted_at is null
      union all
      select p.id, p.parent_id, p.title, p.slug, p.kind, p.visibility, p.updated_at, p.sort_key from page p join sub on p.parent_id = sub.id where p.deleted_at is null
    )
    select sub.*, d.value_text as description from sub
    left join prop_value d on d.page_id = sub.id and d.property_id = ${SYS.description}`)
  const kids = new Map<string | null, R[]>()
  for (const r of rows.sort((a, b) => a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0)) kids.set(r.parentId, [...(kids.get(r.parentId) ?? []), r])
  const out: { id: string, parentId: string | null, title: string, slug: string | null, kind: string, description: string | null, updatedAt: number }[] = []
  const walk = (r: R) => {
    if (atLeast(r.visibility, floor)) out.push({ id: r.id, parentId: r.parentId, title: r.title, slug: r.slug, kind: r.kind, description: r.description || null, updatedAt: r.updatedAt })
    for (const k of kids.get(r.id) ?? []) walk(k)
  }
  const root = rows.find(r => r.id === rootId)
  if (root) walk(root)
  return paging ? { total: out.length, pages: out.slice(paging.offset, paging.offset + paging.limit) } : { pages: out }
}
