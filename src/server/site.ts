import { and, eq, inArray, isNull } from 'drizzle-orm'
import { chunk, type DB } from './db'
import * as t from './db/schema'
import { HttpError, loadPage, pageTitles } from './core/pages'
import { permitted, readerFor, type Reader } from './core/access'
import { resolveWorkspace, siteOf, getWorkspace, workspaceCss, type SiteSettings } from './core/workspaces'
import { CMS_PAGE, cmsCollection, cmsPage, filled, iconImg, pageMeta } from './core/cms'
import { fillTitles } from './core/page-text'
import { documentTitle, type PageMeta } from '@/shared/page-meta'
import { excerptOf, textBlocks } from '@/shared/page-text'
import { parseMd } from '@/shared/markdown'
import { CANVAS_CSS, esc } from './core/canvas'
import canvasLook from '@/shared/canvas.css?raw'
import slidesLook from '@/shared/slides.css?raw'
import { printRule, slidesTree } from '@/shared/slide-render'
import { parseDeck } from '@/shared/slides'
import siteScript from 'virtual:myo-site-script'
import { findViewCollection, queryRows } from './core/collections'
import { stylesOn, type CodeEnv } from './core/code'
import { isCopyable } from './core/copy'
import { openShare } from './core/share'
import { openPreview, previewProblems } from './core/preview'
import type { BodyFont } from '@/shared/model'
import { compileCss, styleText } from '@/shared/css'
import { SAFE_MODE_KEY } from '@/shared/safe-mode'
import { mentionedIds, splitMentions, UNKNOWN_PAGE } from '@/shared/mentions'
import { boardColumns, boardGroup } from '@/shared/board'
import { SYS, SYS_CREATED, SYS_IMAGES, SYS_UPDATED, cropPosition, ownCoverPosition, listOf, refUrl, fileUrl, slugsOf, type CollectionSchema, type Face, type PropertyDef, type ThumbWidth, type ViewDef } from '@/shared/model'
import { fileIdInUrl, fragmentOf } from '@/shared/file-ref'
import { cutOf, cutThumb } from '@/shared/icon-cut'
import { faviconUrl } from '@/shared/favicon'
import { emojiUrl, type EmojiStyle } from '@/shared/emoji-style'
import { readSetting } from './core/instance'
import { LOGO } from './logo'
import { columnsOf, galleryCover, type Row } from '@/shared/view'

// Read-only public site, like Notion's "publish to web": every public page is readable under
// /s/<workspace>/<page>. Workspace site settings only pick the home page, search indexing and canonical
// URLs. Data comes from the CMS read model with an anonymous reader, so the site and the CMS API always
// agree about what is public.

const CACHE_SECONDS = 60

/** The admin build's stylesheet, found once in index.html; the dev server serves the source instead. */
let stylesheet: string | null = null
async function stylesheetHref(assets: Fetcher, origin: string) {
  if (stylesheet) return stylesheet
  const html = await (await assets.fetch(new Request(`${origin}/index.html`))).text().catch(() => '')
  const href = /<link[^>]+rel="stylesheet"[^>]+href="([^"]+\.css)"/.exec(html)?.[1]
  if (href) stylesheet = href
  return href ?? '/src/client/styles.css?direct'
}

interface Space { workspaceId: string, homeId: string | null, seg: string, title: string, settings: SiteSettings, reader: Reader, font: BodyFont, mentionIcons: boolean, emojiStyle: EmojiStyle, css: string | null, favicon: string }

/** The workspace's icon, else the instance's, which is looked up only then. */
const faviconOf = async (db: DB, workspaceIcon: string | null, style?: EmojiStyle) => faviconUrl(workspaceIcon, workspaceIcon ? null : await readSetting<string>(db, 'icon'), style)

async function resolveSpace(db: DB, seg: string): Promise<Space | null> {
  // The workspace segment is its alias, or its id for workspaces without one.
  const ws = await resolveWorkspace(db, seg)
  if (!ws) return null
  const settings = siteOf(ws)
  const reader = await readerFor(db, { kind: 'anon' }, ws.id)
  // Without a chosen home, the first public top-level page.
  let homeId = settings.home ?? null
  if (!homeId) {
    const [first] = await db.select({ id: t.page.id }).from(t.page)
      .where(and(eq(t.page.workspaceId, ws.id), isNull(t.page.parentId), isNull(t.page.deletedAt), eq(t.page.isPublic, true))).orderBy(t.page.sortKey).limit(1)
    homeId = first?.id ?? null
  }
  // The site is named after its home page when that is public, else after the workspace.
  const [home] = homeId ? await db.select({ title: t.page.title, isPublic: t.page.isPublic }).from(t.page).where(eq(t.page.id, homeId)) : []
  return { workspaceId: ws.id, homeId, seg: ws.alias ?? ws.id, title: home?.isPublic ? home.title : ws.name, settings, reader, font: ws.font, mentionIcons: ws.mentionIcons, emojiStyle: ws.emojiStyle, css: await workspaceCss(db, ws), favicon: await faviconOf(db, ws.icon, ws.emojiStyle) }
}

const hrefIn = (space: Space, pageId: string, slug: string | null | undefined) =>
  `/s/${encodeURIComponent(space.seg)}${pageId === space.homeId ? '' : `/${encodeURIComponent(slug ?? pageId)}`}`

async function pageHref(db: DB, space: Space, pageId: string) {
  if (pageId === space.homeId) return hrefIn(space, pageId, null)
  const [p] = await db.select({ slug: t.page.slug }).from(t.page).where(eq(t.page.id, pageId))
  return hrefIn(space, pageId, p?.slug)
}

/** Paths of those of `ids` that are public pages of the workspace, all at once: a canvas may link hundreds. */
async function publicHrefs(db: DB, space: Space, ids: string[]) {
  const out = new Map<string, string>()
  for (const c of chunk([...await permitted(db, space.reader, ids)], 1)) {
    for (const p of await db.select({ id: t.page.id, slug: t.page.slug }).from(t.page).where(inArray(t.page.id, c))) out.set(p.id, hrefIn(space, p.id, p.slug))
  }
  return out
}

/** A public page's path on its workspace's site (/s/…), or null when the page is not public. */
export async function publicPath(db: DB, pageId: string) {
  const [p] = await db.select({ workspaceId: t.page.workspaceId, isPublic: t.page.isPublic, deletedAt: t.page.deletedAt }).from(t.page).where(eq(t.page.id, pageId))
  if (!p || !p.isPublic || p.deletedAt) return null
  const space = await resolveSpace(db, p.workspaceId)
  return space ? pageHref(db, space, pageId) : null
}

type HrefsOf = (pageIds: string[]) => Promise<Map<string, string>>

/** Rewrite CMS links (myo:page/<id>) to reader URLs; pages without one become plain text. */
async function relink(hrefsOf: HrefsOf, html: string) {
  const href = await hrefsOf([...new Set([...html.matchAll(/href="myo:page\/([^"]+)"/g)].map(m => m[1]))])
  return html.replace(/<a href="myo:page\/([^"]+)"([^>]*)>([\s\S]*?)<\/a>/g, (_, id, rest, inner) =>
    href.get(id) ? `<a href="${esc(href.get(id))}"${rest}>${inner}</a>` : `<span class="page-mention-unlinked">${inner}</span>`)
}

/** A /files URL's thumbnail; anything else (an external image) as it is. */
const thumb = (url: string, w: ThumbWidth) => fileIdInUrl(url) ? `${url.split('#')[0]}?w=${w}${fragmentOf(url)}` : url

/** Where each page mentioned in text values leads: its title and site path when linkable, else null. */
type Mentions = Map<string, { href: string, title: string } | null>

async function mentionTargets(db: DB, hrefsOf: HrefsOf, values: unknown[]): Promise<Mentions> {
  const ids = new Set<string>()
  const collect = (v: unknown) => { if (typeof v === 'string') mentionedIds(v).forEach(id => ids.add(id)); else if (Array.isArray(v)) v.forEach(collect) }
  values.forEach(collect)
  const titles = await pageTitles(db, [...ids]), hrefs = await hrefsOf([...ids])
  const out: Mentions = new Map()
  for (const id of ids) { const href = hrefs.get(id); out.set(id, href ? { href, title: titles[id]?.title ?? '' } : null) }
  return out
}

/**
 * A text value with its page mentions, by the body's rule: a page the site may link to becomes a link, any other
 * shows only its written label (or a neutral placeholder), never its title or id.
 */
function mentionText(text: string, mentions: Mentions) {
  return splitMentions(text).map(s => {
    if ('text' in s) return esc(s.text)
    const target = mentions.get(s.id)
    return target ? `<a href="${esc(target.href)}">${esc(s.label || target.title || '未命名')}</a>` : `<span class="page-mention-hidden">${esc(s.label || UNKNOWN_PAGE)}</span>`
  }).join('')
}

function cell(v: unknown, links: Map<string, string>, mentions: Mentions): string {
  if (v === null || v === undefined || v === '') return ''
  if (Array.isArray(v)) return v.map(x => cell(x, links, mentions)).filter(Boolean).join('、')
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    if ('url' in o && typeof o.url === 'string') return /\.(png|jpe?g|gif|webp|svg|avif)(\?|$)/i.test(String(o.name ?? o.url)) || String(o.mime ?? '').startsWith('image/') ? `<img src="${esc(thumb(o.url, 320))}" alt="" class="cell-img">` : `<a href="${esc(o.url)}">${esc(o.name ?? '文件')}</a>`
    if ('title' in o && 'id' in o) return links.get(String(o.id)) ? `<a href="${esc(links.get(String(o.id)))}">${esc(o.title)}</a>` : esc(o.title)
    if ('start' in o) return esc(o.end ? `${o.start} → ${o.end}` : o.start)
  }
  if (typeof v === 'boolean') return v ? '✓' : ''
  if (typeof v === 'string') return mentionText(v, mentions)
  return esc(v)
}

/** A moment, in UTC until the page's script puts it in the reader's time zone: pages are cached, and the server does not know the zone. */
const moment = (at: number) => { const iso = new Date(at).toISOString(); return `<time datetime="${iso}">${iso.slice(0, 16).replace('T', ' ')} UTC</time>` }

// Pixiv's mark for a work of several pictures (Lucide's `images`, ISC).
const IMAGES_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m22 11-1.296-1.296a2.4 2.4 0 0 0-3.408 0L11 16"/><path d="M4 8a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2"/><circle cx="13" cy="7" r="1" fill="currentColor"/><rect x="8" y="2" width="14" height="14" rx="2"/></svg>'

/** Rows a site view shows at once. */
const SITE_ROWS = 100

/**
 * A collection view rendered as static HTML, public members only, one page of SITE_ROWS rows. `page` is the
 * collection page's own `?page=` (it gets page links); an embedded view shows its first page and links to the
 * collection for the rest.
 */
async function renderView(db: DB, reader: Reader, hrefsOf: HrefsOf, collectionId: string, view: ViewDef | undefined, page: number | null) {
  const col = await loadPage(db, collectionId)
  const schema: CollectionSchema = col.slots.schema ?? { properties: [] }
  const v = view ?? col.slots.views?.[0]
  const slice = { limit: SITE_ROWS, offset: ((page ?? 1) - 1) * SITE_ROWS }
  const { rows, total } = await queryRows(db, collectionId, schema, { reader, filters: v?.filters, sorts: v?.sorts, ...slice, pictures: v?.type === 'gallery' })
  const readable = new Map((await cmsCollection(db, reader, collectionId, '', v?.id, slice).catch(() => ({ pages: [] as { id: string, properties: Record<string, unknown> }[] }))).pages.map(p => [p.id, p.properties]))
  const more = await pager(hrefsOf, collectionId, page, total)
  const links = await hrefsOf(rows.map(r => r.id))
  const defs = v ? columnsOf(v, schema).filter(d => !d.internal) : []
  const mentions = await mentionTargets(db, hrefsOf, [...readable.values()].flatMap(props => defs.map(d => props[d.name])))
  const value = (r: Row, d: PropertyDef) => d.id === SYS_CREATED ? moment(r.createdAt) : d.id === SYS_UPDATED ? moment(r.updatedAt) : d.id === SYS_IMAGES ? String(r.images)
    : cell(readable.get(r.id)?.[d.name], links, mentions)
  /** On a card, where no header names it: as CardProp in the admin. */
  const cardValue = (r: Row, d: PropertyDef) => {
    const html = value(r, d)
    if (d.type === 'checkbox') return `<span${html ? '' : ' class="site-card-name"'}><input type="checkbox" tabindex="-1"${html ? ' checked' : ''}> ${esc(d.name)}</span>`
    return html && (d.type === 'number' || d.type === 'date') ? `<span class="site-card-name">${esc(d.name)}</span> ${html}` : html
  }
  // The title link covers the card (::after); links inside property values sit above it, since links cannot nest.
  const titled = (r: { id: string, title: string }) => links.get(r.id) ? `<a class="site-card-title" href="${esc(links.get(r.id))}">${esc(r.title || '未命名')}</a>` : `<span class="site-card-title">${esc(r.title || '未命名')}</span>`
  // An internal property's options and values stay off the site: such a board shows as a table, like one without its property.
  const group = v?.type === 'board' ? boardGroup(v, schema) : undefined
  if (group && !group.internal) {
    return `<div class="site-board">${boardColumns(rows, group).map(c => {
      const cards = c.rows.map(r => `<div class="site-card">${titled(r)}${defs.filter(d => value(r, d)).map(d => `<span class="site-card-prop">${cardValue(r, d)}</span>`).join('')}</div>`).join('')
      // Paged, a column holds only this page's share of its members, so no count.
      return `<div class="site-board-col"><div class="site-board-head">${c.option ? `<span class="site-chip opt-${esc(c.option.color)}">${esc(c.option.name)}</span>` : '未设置'}${total <= SITE_ROWS ? ` ${c.rows.length}` : ''}</div>${cards}</div>`
    }).join('')}</div>${more}`
  }
  if (v?.type === 'gallery') {
    const counted = defs.some(d => d.id === SYS_IMAGES), listed = defs.filter(d => d.id !== SYS_IMAGES).slice(0, 3)
    return `<div class="site-gallery">${rows.map(r => {
      const { url: cover, position } = galleryCover(v, r)
      return `<div class="site-card"><span class="site-card-cover">${cover ? `<img src="${esc(cover)}" alt="" loading="lazy" style="object-position:${position}">` : ''}${counted && r.images > 1 ? `<span class="site-card-images" title="${r.images} 张图">${IMAGES_ICON}${r.images}</span>` : ''}</span>${titled(r)}${listed.map(d => cardValue(r, d)).filter(Boolean).map(html => `<span class="site-card-prop">${html}</span>`).join('')}</div>`
    }).join('')}</div>${more}`
  }
  return `<div class="site-table"><table><thead><tr><th>标题</th>${defs.map(d => `<th>${esc(d.name)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr><td>${links.get(r.id) ? `<a href="${esc(links.get(r.id))}">${esc(r.title || '未命名')}</a>` : esc(r.title || '未命名')}</td>${defs.map(d => `<td>${value(r, d)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${more}`
}

/** Page links under a collection page's view, or a link to the collection under an embedded one. */
async function pager(hrefsOf: HrefsOf, collectionId: string, page: number | null, total: number) {
  if (total <= SITE_ROWS) return ''
  if (page === null) {
    const href = (await hrefsOf([collectionId])).get(collectionId)
    return `<p class="site-pager">${href ? `<a href="${esc(href)}">查看全部 ${total} 项</a>` : `共 ${total} 项，这里显示前 ${SITE_ROWS} 项`}</p>`
  }
  return pageLinks(page, Math.ceil(total / SITE_ROWS))
}

/** Links to the pages before and after this one; `anchor` is where on the page they lead. */
function pageLinks(page: number, pages: number, anchor = '') {
  if (pages <= 1) return ''
  const link = (n: number, label: string) => n >= 1 && n <= pages ? `<a href="${n === 1 ? '?' : `?page=${n}`}${anchor}">${label}</a>` : `<span>${label}</span>`
  return `<p class="site-pager">${link(page - 1, '上一页')}<span>第 ${page} / ${pages} 页</span>${link(page + 1, '下一页')}</p>`
}

const ENHANCE = `<script type="module">${siteScript}</script>`

// In the app's layer, below style pages (shared/css.ts).
const SITE_CSS = `@layer myo{body{background:var(--myo-paper);color:var(--myo-ink);margin:0}
.lightbox{position:fixed;inset:0;z-index:50;background:rgba(0,0,0,.85);display:flex;align-items:center;justify-content:center;cursor:zoom-out;animation:lightbox-in .15s ease-out}.lightbox img{max-width:96vw;max-height:96vh;object-fit:contain}@keyframes lightbox-in{from{opacity:0}}@media (prefers-reduced-motion:reduce){.lightbox{animation:none}}
.site{max-width:46rem;margin:0 auto;padding:1.5rem 1.25rem 5rem}
.site-crumbs{font:13px var(--font-sans);color:var(--myo-muted);margin-bottom:2rem}.site-crumbs a{color:inherit;text-decoration:none}.site-crumbs a:hover{color:var(--myo-ink)}.site-crumbs .site-copy{float:right;margin-left:1rem;color:var(--myo-accent)}
.site-cover{height:14rem;overflow:hidden;container-type:size;background:var(--myo-sunken)}.site-cover img{width:100%;height:100%;object-fit:cover}
.site-icon{font-size:3rem;line-height:1;margin-bottom:.5rem}.site-icon-img{width:3.5rem;height:3.5rem;object-fit:contain}
.site h1.site-title{font-family:var(--font-body);font-size:2.1rem;margin:0 0 1rem;font-weight:600}
.site-props{display:grid;grid-template-columns:8rem 1fr;gap:.35rem .75rem;font:14px var(--font-sans);border-block:1px solid var(--myo-line);padding:.75rem 0;margin-bottom:2rem}.site-props dt{color:var(--myo-muted)}.site-props dd{margin:0}
.site-props a{color:var(--myo-accent);text-decoration:none}.site-props a:hover{text-decoration:underline}.page-mention-unlinked{color:var(--myo-muted)}
.site-section{margin-top:3rem;font:13px var(--font-sans);color:var(--myo-muted)}.site-section ul{list-style:none;padding:0;margin:.5rem 0 0}.site-section li{margin:.25rem 0}.site-section a{color:var(--myo-accent);text-decoration:none}
.site-table{overflow-x:auto;font-family:var(--font-sans)}.site-table table{width:100%;border-collapse:collapse;font-size:14px}.site-table th,.site-table td{text-align:left;padding:.4rem .6rem;border-bottom:1px solid var(--myo-line);white-space:nowrap}.site-table th{color:var(--myo-muted);font-weight:400}.cell-img{height:1.5rem;width:auto;border-radius:3px;margin:0}
.site-pager{display:flex;gap:1rem;justify-content:center;font-family:var(--font-sans);font-size:14px;color:var(--myo-muted)}.site-pager span{color:var(--myo-muted)}
.site-gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(10rem,1fr));gap:.75rem;font-family:var(--font-sans)}.site-card{position:relative;display:flex;flex-direction:column;border:1px solid var(--myo-line);border-radius:8px;overflow:hidden;text-decoration:none;color:var(--myo-ink);background:var(--myo-surface)}.site-card-cover{position:relative;aspect-ratio:4/5;container-type:size;background:var(--myo-sunken)}.site-card-cover img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;margin:0;border-radius:0;max-height:none}.site-card-images{position:absolute;top:.4rem;right:.4rem;display:inline-flex;align-items:center;gap:.25rem;height:1.25rem;padding:0 .4rem;border-radius:999px;background:rgb(0 0 0/.55);color:#fff;font-size:11.5px;font-weight:500;font-variant-numeric:tabular-nums}.site-card-title{padding:.5rem .6rem .2rem;font-size:14px;font-weight:500;color:inherit;text-decoration:none}a.site-card-title::after{content:'';position:absolute;inset:0}.site-card-prop a{position:relative;z-index:1}.site-card-name{color:var(--myo-muted)}.site-card-prop input{pointer-events:none;margin:0 .15rem 0 0;vertical-align:-.1em;accent-color:var(--myo-accent)}.site-card-prop{padding:0 .6rem .3rem;font-size:12px;color:var(--myo-ink-soft)}
.site-board{display:flex;align-items:flex-start;gap:.75rem;overflow-x:auto;padding-bottom:.5rem;font-family:var(--font-sans);line-height:1.5}.site-board .site-card{padding-bottom:.3rem}.site-board-col{flex:0 0 15rem;display:flex;flex-direction:column;gap:.5rem;padding:.5rem;border-radius:8px;background:var(--myo-sunken)}.site-board-head{display:flex;align-items:center;gap:.25rem;min-height:1.5rem;font-size:13px;color:var(--myo-muted)}.site-chip{display:inline-block;padding:1px 6px;margin-right:.25rem;border-radius:4px;color:var(--myo-ink)}
.safe-mode-bar{position:fixed;bottom:12px;left:50%;transform:translateX(-50%);z-index:60;background:#7a4a12;color:#fff;font:13px var(--font-sans);padding:6px 16px;border-radius:999px}.safe-mode-bar button{color:inherit;background:none;border:0;text-decoration:underline;cursor:pointer;font:inherit}
.site-foot{margin-top:4rem;font:12px var(--font-sans);color:var(--myo-muted)}
.site-foot a{color:inherit;text-decoration:none;white-space:nowrap}.site-foot svg{display:inline-block;height:1.7em;width:auto;margin-left:.15em;vertical-align:-.504em}.site-foot a:hover{color:var(--myo-ink);text-decoration:underline}}`

export async function renderSitePage(db: DB, assets: Fetcher, url: URL, spaceSeg: string, pageSeg: string | undefined, safe = false, styles = true): Promise<Response> {
  const space = await resolveSpace(db, spaceSeg)
  if (!space) throw new HttpError(404, 'Not found')
  // Page segment: a slug in this workspace or a page id.
  let pageId = space.homeId, alias = false
  if (pageSeg) {
    const [hit] = await db.select({ pageId: t.pageSlug.pageId, position: t.pageSlug.position }).from(t.pageSlug)
      .where(and(eq(t.pageSlug.workspaceId, space.workspaceId), eq(t.pageSlug.slug, pageSeg)))
    pageId = hit?.pageId ?? pageSeg
    alias = !!hit && hit.position > 0
  }
  if (!pageId || !(await permitted(db, space.reader, [pageId])).has(pageId)) throw new HttpError(404, 'Not found')
  const slug = slugsOf((await loadPage(db, pageId)).slots.props ?? {})[0]
  // One address per page: the home page has the site's, others their slug, else their id.
  // Only for a page the reader may see: the redirect tells that it exists, and its current address. Not
  // Response.redirect(), whose headers nobody can add to (cache.ts does).
  if (spaceSeg !== space.seg || (pageSeg ?? '') !== (pageId === space.homeId ? '' : slug ?? pageId)) {
    const to = new URL(hrefIn(space, pageId, slug), url)
    to.search = url.search
    // An alias is a former address, moved for good. An id is not: the slug it leads to may change. Neither may be
    // kept without asking again: a browser remembers a cached 301 past the next change of the slug.
    return new Response(null, { status: alias ? 301 : 302, headers: { location: to.toString(), 'cache-control': 'no-cache' } })
  }
  return renderPage(db, assets, url, pageId, space.reader, {
    components: { siteName: space.title, siteUrl: `${url.origin}/s/${encodeURIComponent(space.seg)}`, pageHref: `/s/${encodeURIComponent(space.seg)}/`, safe },
    // Links reach public pages of this workspace only.
    hrefsOf: ids => publicHrefs(db, space, ids),
    siteTitle: space.title, favicon: space.favicon, home: `/s/${encodeURIComponent(space.seg)}`, font: space.font, mentionIcons: space.mentionIcons, emojiStyle: space.emojiStyle, css: styles ? { workspace: space.css } : null,
    index: !!space.settings.index, copy: await isCopyable(db, pageId) ? `/copy/${pageId}` : undefined,
    canonical: space.settings.canonical && slug ? space.settings.canonical.replace('{slug}', encodeURIComponent(slug)) : null,
  })
}

/** A shared page, or one below it: readable by anyone holding the token, as far as the link reaches (core/share.ts). Never indexed. */
export async function renderSharedPage(db: DB, assets: Fetcher, url: URL, token: string, pageSeg: string | undefined, safe = false, styles = true): Promise<Response> {
  const share = await openShare(db, token, pageSeg)
  const space = share && await resolveSpace(db, share.reader.workspaceId)
  if (!share || !space) throw new HttpError(404, 'Not found')
  const base = `/share/${encodeURIComponent(token)}`, pageId = pageSeg ?? share.root
  // Pages the link opens stay under it; links out of them go to the workspace's public site, when the target is public.
  const hrefsOf: HrefsOf = async ids => {
    const inside = await share.opens(ids)
    const out = await publicHrefs(db, space, ids.filter(id => !inside.has(id)))
    for (const id of inside) out.set(id, id === share.root ? base : `${base}/${id}`)
    return out
  }
  // Components know one address for every page (`pageHref`), so pages outside the link are asked for here too.
  const own = pageSeg ? (await hrefsOf([pageSeg])).get(pageSeg) : base
  if (!own) throw new HttpError(404, 'Not found')
  if (pageSeg && own !== `${base}/${pageSeg}`) return new Response(null, { status: 302, headers: { location: new URL(own, url).toString(), 'cache-control': 'no-cache' } })
  return renderPage(db, assets, url, pageId, share.reader, {
    components: { siteName: space.title, siteUrl: `${url.origin}/s/${encodeURIComponent(space.seg)}`, pageHref: share.subpages ? `${base}/` : `/s/${encodeURIComponent(space.seg)}/`, share: token, safe },
    hrefsOf, shared: share.root,
    siteTitle: space.title, favicon: space.favicon, home: null, index: false, canonical: null, font: space.font, mentionIcons: space.mentionIcons, emojiStyle: space.emojiStyle, css: styles ? { workspace: space.css } : null,
  })
}

/** An agent's preview (core/preview.ts): the page as its site shows it, but read with the agent's own access. */
export async function renderPreview(db: DB, assets: Fetcher, url: URL, ticket: string, env: CodeEnv & { BETTER_AUTH_SECRET: string }): Promise<Response> {
  const { pageId, reader } = await openPreview(db, env.BETTER_AUTH_SECRET, ticket)
  const space = await resolveSpace(db, reader.workspaceId)
  if (!space) throw new HttpError(404, 'Not found')
  return renderPage(db, assets, url, pageId, reader, {
    components: { siteName: space.title, siteUrl: `${url.origin}/s/${encodeURIComponent(space.seg)}`, pageHref: `/s/${encodeURIComponent(space.seg)}/`, preview: ticket, safe: env.SAFE_MODE === 'true' },
    hrefsOf: async ids => new Map([...await publicHrefs(db, space, ids), [pageId, url.pathname]]),
    siteTitle: space.title, favicon: space.favicon, home: null, index: false, canonical: null, font: space.font, mentionIcons: space.mentionIcons, emojiStyle: space.emojiStyle, css: stylesOn(env) ? { workspace: space.css } : null,
    preview: { problems: await previewProblems(db, env, reader, pageId) },
  })
}

/** What the component runtime needs on a public or shared page (src/components/context.ts). */
interface ComponentHost { siteName: string, siteUrl: string, pageHref: string, share?: string, preview?: string, safe: boolean }

// Bare `react` imports (esm.sh packages built with ?external=react) resolve to the runtime's one React.
const IMPORT_MAP = JSON.stringify({ imports: {
  'react': '/myo-components/react.js', 'react/jsx-runtime': '/myo-components/jsx-runtime.js', 'react/jsx-dev-runtime': '/myo-components/jsx-runtime.js',
  'react-dom': '/myo-components/react-dom.js', 'react-dom/client': '/myo-components/react-dom-client.js',
} })
const scriptJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c')

function componentScripts(host: ComponentHost, page: PageMeta) {
  const ctx = { site: { name: host.siteName, url: host.siteUrl }, page, pageHref: host.pageHref, share: host.share, preview: host.preview, safe: host.safe }
  return `<script type="importmap">${IMPORT_MAP}</script><script>globalThis.__myo=${scriptJson(ctx)}</script>
<script type="module">import { mountAll } from '/myo-components/runtime.js'; mountAll(document.querySelector('article, .site-deck'))</script>`
}

interface RenderMode {
  /** Where to copy the page from, when anyone may. */
  copy?: string
  /** Present when components may mount. */
  components: ComponentHost
  hrefsOf: HrefsOf, siteTitle: string, favicon: string, home: string | null, index: boolean, canonical: string | null
  /** The page a share link was made for, when one opened this page. */
  shared?: string
  /** The workspace's typography settings. */
  font: BodyFont, mentionIcons: boolean, emojiStyle: EmojiStyle
  /** A preview: never stored by anyone, and its problems go to the browser's console. */
  preview?: { problems: string[] }
  /** The workspace's global CSS; null when style pages are switched off. */
  css: { workspace: string | null } | null
}

/** The workspace's global CSS, the styles set on the page and its ancestors, then those the body includes. A reader in safe mode (this browser only) drops them. */
function userStyles(css: RenderMode['css'], pageId: string, styles: { id: string, css: string, via: string }[]) {
  if (!css) return ''
  const sheets = [...(css.workspace ? [compileCss(css.workspace, 'document')] : []), ...styles.map((s, n) => compileCss(s.css, s.via === 'include' ? { page: s.id } : { tree: pageId, n, document: true }))]
  const out = sheets.map(s => 'css' in s ? `<style data-myo-user-css>${styleText(s.css)}</style>` : '').join('')
  return out && `${out}<script>try{if(/[?&]safemode=1(&|$)/.test(location.search)||localStorage.getItem('${SAFE_MODE_KEY}')==='1')document.querySelectorAll('style[data-myo-user-css]').forEach(e=>e.remove())}catch{}</script>`
}

/** A page's icon that is an emoji. */
function emojiHtml(style: EmojiStyle, emoji: string) {
  const drawn = emojiUrl(style, emoji)
  return drawn ? `<img class="site-icon-img" src="${drawn}" alt="${esc(emoji)}">` : esc(emoji)
}

/** The cover across the top of a page. */
function banner(cover: string, own: number | null, files: Record<string, { face?: Face }>) {
  const face = files[fileIdInUrl(cover) ?? '']?.face
  return `<div class="site-cover"><img src="${esc(thumb(cover, 1600))}" alt="" style="object-position:${cropPosition('banner', own, face)}"></div>`
}

// Keeping this line on public and share pages is a licence term (ATTRIBUTION.md); removing or hiding it requires a commercial licence.
const siteFoot = (site = '', before = '') => `<footer class="site-foot">${before}${esc(site)}<span class="site-powered">${site && ' · '}<a href="https://github.com/project-epb/myosotis-cms" target="_blank" rel="noopener" title="© dragon-fish 及 Myosotis 贡献者，AGPL-3.0">Powered by ${LOGO}</a></span></footer>`

async function renderPage(db: DB, assets: Fetcher, url: URL, pageId: string, reader: Reader, mode: RenderMode): Promise<Response> {
  const [meta] = await db.select({ latestRevId: t.page.latestRevId, kind: t.page.kind, coverPosition: t.propValue.valueNum }).from(t.page)
    .leftJoin(t.propValue, and(eq(t.propValue.pageId, t.page.id), eq(t.propValue.propertyId, SYS.coverPosition))).where(eq(t.page.id, pageId))

  // `?page=` turns the pages of a collection's rows, or of any other page's list of children.
  const n = Math.max(1, Math.floor(Number(url.searchParams.get('page'))) || 1)
  const page = await cmsPage(db, reader, pageId, url.origin, { html: true, drawCanvas: true, mentionIcons: mode.mentionIcons, emojiStyle: mode.emojiStyle, childrenOffset: meta.kind === 'page' ? (n - 1) * CMS_PAGE : 0 })
  let body = await relink(mode.hrefsOf, page.html ?? '')
  // Embedded views become static tables / galleries.
  for (const m of [...body.matchAll(/<div class="view-embed" data-view-id="([^"]+)"><\/div>/g)]) {
    const colId = await findViewCollection(db, m[1])
    const col = colId ? await loadPage(db, colId) : null
    body = body.replace(m[0], col && (await permitted(db, reader, [colId!])).has(colId!) ? await renderView(db, reader, mode.hrefsOf, colId!, col.slots.views?.find(v => v.id === m[1]), null) : '')
  }
  if (meta.kind === 'collection') body += await renderView(db, reader, mode.hrefsOf, pageId, undefined, n)

  let crumbs: string[] = [], top = false
  for (let cur = (await db.select({ p: t.page.parentId }).from(t.page).where(eq(t.page.id, pageId)))[0]?.p; cur;) {
    const [p] = await db.select({ id: t.page.id, title: t.page.title, parentId: t.page.parentId, isPublic: t.page.isPublic }).from(t.page).where(eq(t.page.id, cur))
    if (!p) break
    const h = (await mode.hrefsOf([p.id])).get(p.id)
    crumbs.unshift(h ? `<a href="${esc(h)}">${esc(p.title || '未命名')}</a>` : p.isPublic ? esc(p.title || '未命名') : '…')
    // Below a shared page the trail starts from it.
    if (p.id === mode.shared) { top = true; break }
    cur = p.parentId
  }
  // The topmost page stands for the site, which is named already.
  if (!top) crumbs = crumbs.slice(1)
  const linked = async (items: { id: string, title: string }[]) => {
    const hrefs = await mode.hrefsOf(items.map(i => i.id))
    return items.filter(i => hrefs.has(i.id)).map(i => `<li><a href="${esc(hrefs.get(i.id))}">${esc(i.title || '未命名')}</a></li>`)
  }
  const childLinks = await linked(page.children)
  const back = await linked((page.backlinks as ({ id: string, title: string } | null)[]).filter((b): b is { id: string, title: string } => !!b))
  const propsHtml = Object.entries(filled(page.properties))
  const relLinks = await mode.hrefsOf(propsHtml.flatMap(([, v]) => (Array.isArray(v) ? v : [v]).flatMap(x => x && typeof x === 'object' && 'id' in x ? [String(x.id)] : [])))
  const propMentions = await mentionTargets(db, mode.hrefsOf, propsHtml.map(([, v]) => v))

  const icon = page.icon ? (page.icon.type === 'emoji' ? emojiHtml(mode.emojiStyle, page.icon.value) : iconImg(thumb(page.icon.url, cutThumb(56, cutOf(page.icon.url))), 'site-icon-img')) : ''
  // The page's own, else its first paragraph. Pages mentioned there are named by the body's rule: the title only of one
  // this reader may see.
  const deck = page.contentModel === 'slides' ? parseDeck(page.markdown) : null
  const words = deck ? slidesTree(deck) : page.contentModel === 'markdown' ? parseMd(page.markdown) : null
  const description = page.description || !words ? page.description ?? '' : (await fillTitles(db, reader, [excerptOf(textBlocks(words))]))[0]
  const copy = mode.copy ? `<a class="site-copy" href="${esc(mode.copy)}">复制到我的工作区</a>` : ''
  const included = (page.styles ?? []).filter(s => s.via === 'include')
  const css = await stylesheetHref(assets, url.origin)
  // The workspace's body font; a reader's custom font lives in their browser and never applies here.
  const html = `<!doctype html><html lang="zh-CN" style="--body-font: var(--font-${mode.font})"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(documentTitle(page.title, mode.siteTitle))}</title>
<link rel="icon" href="${esc(mode.favicon)}">
<meta name="description" content="${esc(description)}">
${mode.index ? '' : '<meta name="robots" content="noindex, nofollow">'}
${mode.canonical ? `<link rel="canonical" href="${esc(mode.canonical)}">` : ''}
<meta property="og:title" content="${esc(page.title)}">${page.cover ? `<meta property="og:image" content="${esc(page.cover)}">` : ''}
<link rel="stylesheet" href="${esc(css)}"><style>${SITE_CSS}${page.contentModel === 'canvas' ? canvasLook + CANVAS_CSS : ''}${deck ? slidesLook + printRule(deck) : ''}</style>${userStyles(mode.css, pageId, page.styles ?? [])}
${body.includes('data-myo-component') ? componentScripts(mode.components, pageMeta(page)) : ''}</head><body>
${deck ? `<main class="site-deck">${body}${siteFoot('', copy && `${copy} · `)}</main>` : `${page.cover ? banner(page.cover, ownCoverPosition({ [SYS.coverPosition]: meta.coverPosition }), page.refs.files) : ''}
<main class="site">
<nav class="site-crumbs">${[mode.home ? `<a href="${esc(mode.home)}">${esc(mode.siteTitle)}</a>` : esc(mode.siteTitle), ...crumbs].filter(Boolean).join(' / ')}${copy}</nav>
${icon ? `<div class="site-icon">${icon}</div>` : ''}<h1 class="site-title">${esc(page.title || '未命名')}</h1>
${propsHtml.length ? `<dl class="site-props">${propsHtml.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${cell(v, relLinks, propMentions)}</dd>`).join('')}</dl>` : ''}
<article class="prose prose-myo max-w-none"${included.length ? ` data-myo-css="${included.map(s => esc(s.id)).join(' ')}"` : ''}>${body}</article>
${childLinks.length ? `<section class="site-section" id="children">子页面<ul>${childLinks.join('')}</ul>${meta.kind === 'page' ? pageLinks(n, Math.ceil(page.childrenTotal / CMS_PAGE), '#children') : ''}</section>` : ''}
${back.length ? `<section class="site-section">引用这一页的页面<ul>${back.join('')}</ul></section>` : ''}
${siteFoot(mode.siteTitle)}
</main>`}${ENHANCE}${mode.preview?.problems.length ? `<script>for(const p of ${scriptJson(mode.preview.problems)})console.warn('[myo] '+p)</script>` : ''}</body></html>`
  const res = new Response(html, { headers: {
    'content-type': 'text/html; charset=utf-8',
    // Browsers revalidate quickly; the edge cache (see cache.ts) carries the load.
    'cache-control': mode.preview ? 'no-store' : `${mode.shared ? 'private' : 'public'}, max-age=${CACHE_SECONDS}`,
    // The address is the credential: outside images and scripts must not receive it.
    // Sandboxed into an origin of its own: it may run code nobody reviewed, which must not reach the session or
    // storage of whoever opens it. Never add allow-same-origin.
    ...(mode.preview ? { 'referrer-policy': 'no-referrer', 'content-security-policy': 'sandbox allow-scripts allow-forms allow-modals' } : {}),
    ...(mode.index ? {} : { 'x-robots-tag': 'noindex, nofollow' }),
  } })
  return res
}

/**
 * The site's 404 page. It must not tell a page that is not public from one that does not exist, so it is made from the
 * workspace alone; and a workspace whose home page visitors may not see is not named: it answers like one that does not exist.
 */
export async function renderNotFound(db: DB, assets: Fetcher, url: URL, spaceSeg?: string, styles = true): Promise<Response> {
  const found = spaceSeg ? await resolveSpace(db, spaceSeg) : null
  const space = found?.homeId && (await permitted(db, found.reader, [found.homeId])).has(found.homeId) ? found : null
  const home = space && esc(hrefIn(space, space.homeId!, null))
  const html = `<!doctype html><html lang="zh-CN" style="--body-font: var(--font-${space?.font ?? 'serif'})"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(documentTitle('找不到页面', space?.title ?? ''))}</title>
<link rel="icon" href="${esc(space?.favicon ?? await faviconOf(db, null))}">
<meta name="robots" content="noindex, nofollow">
<link rel="stylesheet" href="${esc(await stylesheetHref(assets, url.origin))}"><style>${SITE_CSS}</style>${userStyles(styles && space ? { workspace: space.css } : null, '', [])}</head><body>
<main class="site">
${space ? `<nav class="site-crumbs"><a href="${home}">${esc(space.title)}</a></nav>` : ''}
<h1 class="site-title">找不到页面</h1>
<article class="prose prose-myo max-w-none"><p>这个页面不存在，或者没有公开。</p>${space ? `<p><a href="${home}">回到首页</a></p>` : ''}</article>
${siteFoot(space?.title)}
</main></body></html>`
  // Not stored: the page may be published any moment.
  return new Response(html, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' } })
}

export async function renderSitemap(db: DB, url: URL, spaceSeg: string): Promise<Response> {
  const space = await resolveSpace(db, spaceSeg)
  if (!space || !space.settings.index) throw new HttpError(404, 'Not found')
  const pages = await db.select({ id: t.page.id, updatedAt: t.page.updatedAt }).from(t.page)
    .where(and(eq(t.page.workspaceId, space.workspaceId), eq(t.page.isPublic, true), isNull(t.page.deletedAt)))
  const urls: string[] = []
  for (const p of pages) urls.push(`<url><loc>${esc(new URL(await pageHref(db, space, p.id), url).toString())}</loc><lastmod>${new Date(p.updatedAt).toISOString()}</lastmod></url>`)
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`, { headers: { 'content-type': 'application/xml' } })
}
