import { and, eq, isNull } from 'drizzle-orm'
import type { DB } from '../db'
import * as t from '../db/schema'
import { HttpError, backlinks, getCollectionSchema, loadPage, pageTitles, parentCollection } from './pages'
import { collectionRows, type Row } from './collections'
import { extractRefs, renderHtml } from '@/shared/markdown'
import { SYS, TEXT_MENTION, normalizeSlug, slugsOf, isImageRef, refUrl, type CollectionSchema, type PropertyDef, type Props } from '@/shared/model'

// The public read model. Only published pages leave through here, and internal properties never do.

type Titles = Awaited<ReturnType<typeof pageTitles>>

function publicRef(id: string, titles: Titles) {
  const p = titles[id]
  return p && p.published ? { id: p.id, title: p.title, slug: p.slug } : null
}

function resolveProps(props: Props, schema: CollectionSchema | null, titles: Titles, origin: string, files: Map<string, typeof t.file.$inferSelect>) {
  const out: Record<string, unknown> = {}
  for (const def of schema?.properties ?? []) {
    if (def.internal) continue
    out[def.name] = resolveValue(def, props[def.id], titles, origin, files)
  }
  return out
}

function resolveValue(def: PropertyDef, v: unknown, titles: Titles, origin: string, files: Map<string, typeof t.file.$inferSelect>) {
  if (v === undefined) return null
  switch (def.type) {
    case 'select': return def.options?.find(o => o.id === v)?.name ?? null
    case 'multi_select': return ((v as string[]) ?? []).map(id => def.options?.find(o => o.id === id)?.name).filter(Boolean)
    case 'relation': return ((v as string[]) ?? []).map(id => publicRef(id, titles)).filter(Boolean)
    case 'files': return ((v as string[]) ?? []).map(id => {
      const f = files.get(id)
      return f ? { id, url: `${origin}/files/${id}`, name: f.name, mime: f.mime } : null
    }).filter(Boolean)
    // Mentions in text become the target's title; the CMS has no link syntax for plain strings.
    case 'text': return typeof v === 'string' ? v.replace(TEXT_MENTION, (_, id) => publicRef(id, titles)?.title ?? '') : v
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
  }
}

/** `force` renders a non-public page (share links); what it links to still follows the public rules. */
export async function cmsPage(db: DB, id: string, origin: string, opts: { force?: boolean } = {}) {
  const loaded = await loadPage(db, id)
  if ((!loaded.page.published && !opts.force) || loaded.page.deletedAt) throw new HttpError(404, 'Not found')
  const col = await parentCollection(db, loaded.page)
  const schema = col ? await getCollectionSchema(db, col.id) : null
  const props = loaded.slots.props ?? {}
  const body = loaded.slots.main ?? ''
  const refs = extractRefs(body)
  const titles = await pageTitles(db, [...refs.pages, ...relationIds(props, schema)])
  const files = await fileRows(db, fileIds(props, schema))
  const html = renderHtml(body, {
    page: pid => { const r = publicRef(pid, titles); return r ? { title: r.title, href: `sili:page/${r.id}` } : titles[pid] ? 'hidden' : null },
    file: fid => `${origin}/files/${fid}`,
  })
  const children = await db.select({ id: t.page.id, title: t.page.title, slug: t.page.slug, kind: t.page.kind })
    .from(t.page).where(and(eq(t.page.parentId, id), isNull(t.page.deletedAt), eq(t.page.published, true))).orderBy(t.page.sortKey)
  const back = await backlinks(db, id)
  const backTitles = await pageTitles(db, [...back.links.map(l => l.id), ...back.relations.flatMap(r => r.pages.map(p => p.id))])
  return {
    id, kind: loaded.page.kind, title: loaded.page.title, slug: loaded.page.slug, slugs: slugsOf(props), ...media(props, origin),
    parent: loaded.page.parentId, collection: col?.id ?? null,
    updatedAt: loaded.page.updatedAt,
    properties: resolveProps(props, schema, titles, origin, files),
    markdown: body,
    html,
    children,
    backlinks: back.links.map(l => publicRef(l.id, backTitles)).filter(Boolean),
    referencedBy: back.relations.map(r => ({
      collection: r.collectionId, property: r.propertyName,
      pages: r.pages.map(p => publicRef(p.id, backTitles)).filter(Boolean),
    })).filter(r => r.pages.length),
  }
}

/**
 * Resolve an address inside a workspace. `redirect` is true when the slug is an alias: the site should
 * 301 to the canonical slug.
 */
export async function cmsSlug(db: DB, rootId: string, raw: string) {
  const slug = normalizeSlug(raw)
  const [hit] = await db.select({ pageId: t.pageSlug.pageId, position: t.pageSlug.position }).from(t.pageSlug)
    .innerJoin(t.page, eq(t.page.id, t.pageSlug.pageId))
    .where(and(eq(t.pageSlug.rootId, rootId), eq(t.pageSlug.slug, slug), isNull(t.page.deletedAt), eq(t.page.published, true)))
  if (!hit) throw new HttpError(404, 'Not found')
  const [page] = await db.select({ slug: t.page.slug }).from(t.page).where(eq(t.page.id, hit.pageId))
  return { id: hit.pageId, slug: page.slug, redirect: hit.position > 0 }
}

export async function cmsCollection(db: DB, id: string, origin: string) {
  const loaded = await loadPage(db, id)
  if (loaded.page.kind !== 'collection' || !loaded.page.published || loaded.page.deletedAt) throw new HttpError(404, 'Not found')
  const schema = loaded.slots.schema ?? { properties: [] }
  const rows: Row[] = await collectionRows(db, id, { publishedOnly: true })
  const titles = await pageTitles(db, rows.flatMap(r => relationIds(r.props, schema)))
  const files = await fileRows(db, rows.flatMap(r => fileIds(r.props, schema)))
  return {
    id, title: loaded.page.title, slug: loaded.page.slug, ...media(loaded.slots.props ?? {}, origin),
    properties: schema.properties.filter(p => !p.internal).map(p => ({ name: p.name, type: p.type, ...(p.options ? { options: p.options.map(o => o.name) } : {}) })),
    pages: rows.map(r => ({
      id: r.id, title: r.title, slug: r.slug, updatedAt: r.updatedAt, ...media(r.props, origin),
      properties: resolveProps(r.props, schema, titles, origin, files),
    })),
  }
}

export const CMS_SYS = SYS
