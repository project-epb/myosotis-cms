import { and, eq, isNull } from 'drizzle-orm'
import type { DB } from './db'
import * as t from './db/schema'
import { HttpError, loadPage, rootOf } from './core/pages'
import { bumpEpoch } from './cache'
import { readPrefs } from './core/instance'
import { cmsCollection, cmsPage } from './core/cms'
import { collectionRows, findViewCollection } from './core/collections'
import { applyView } from '@/shared/view'
import { COVER_FROM_BODY, COVER_FROM_PAGE, SYS, aliasProblem, isImageRef, refUrl, fileUrl, slugsOf, type CollectionSchema, type ThumbWidth, type Props, type ViewDef } from '@/shared/model'

// Read-only public site, like Notion's "publish to web": every `public` page is readable under
// /s/<workspace>/<page>. Workspace settings (sys.site on the root page) only pick the home page, search
// indexing and canonical URLs. Data comes from the CMS read model, so the site and the CMS API always
// agree about what is public.

export interface SiteSettings {
  /** Page shown at /s/<workspace>; defaults to the workspace root. Must be public to show. */
  home?: string
  index?: boolean
  /** e.g. https://example.com/wiki/{slug} */
  canonical?: string
}
export const siteSettings = (props: Props): SiteSettings => (props['sys.site'] && typeof props['sys.site'] === 'object' ? props['sys.site'] as SiteSettings : {})

const CACHE_SECONDS = 60
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** The admin build's stylesheet, found once in index.html; the dev server serves the source instead. */
let stylesheet: string | null = null
async function stylesheetHref(assets: Fetcher, origin: string) {
  if (stylesheet) return stylesheet
  const html = await (await assets.fetch(new Request(`${origin}/index.html`))).text().catch(() => '')
  const href = /<link[^>]+rel="stylesheet"[^>]+href="([^"]+\.css)"/.exec(html)?.[1]
  if (href) stylesheet = href
  return href ?? '/src/client/styles.css?direct'
}

interface Space { rootId: string, homeId: string, seg: string, title: string, settings: SiteSettings }

async function resolveSpace(db: DB, seg: string): Promise<Space | null> {
  // The workspace segment is its alias, or the root page id for workspaces without one.
  const [byAlias] = await db.select({ rootId: t.workspaceAlias.rootId }).from(t.workspaceAlias).where(eq(t.workspaceAlias.alias, seg.toLowerCase()))
  const id = byAlias?.rootId ?? seg
  const [root] = await db.select({ id: t.page.id, parentId: t.page.parentId, title: t.page.title, slug: t.page.slug, deletedAt: t.page.deletedAt }).from(t.page).where(eq(t.page.id, id))
  if (!root || root.parentId || root.deletedAt) return null
  const settings = siteSettings((await loadPage(db, root.id)).slots.props ?? {})
  const homeId = settings.home ?? root.id
  // A private root's title is not shown; the home page's title names the site instead.
  const visible = async (id: string) => (await db.select({ v: t.page.visibility, title: t.page.title }).from(t.page).where(eq(t.page.id, id)))[0]
  const rootRow = await visible(root.id)
  const homeRow = homeId === root.id ? rootRow : await visible(homeId)
  const title = rootRow?.v === 'public' ? root.title : homeRow?.v === 'public' ? homeRow.title : ''
  const [alias] = await db.select({ alias: t.workspaceAlias.alias }).from(t.workspaceAlias).where(eq(t.workspaceAlias.rootId, root.id))
  return { rootId: root.id, homeId, seg: alias?.alias ?? root.id, title, settings }
}

async function pageHref(db: DB, space: Space, pageId: string) {
  if (pageId === space.homeId) return `/s/${encodeURIComponent(space.seg)}`
  const [p] = await db.select({ slug: t.page.slug }).from(t.page).where(eq(t.page.id, pageId))
  return `/s/${encodeURIComponent(space.seg)}/${encodeURIComponent(p?.slug ?? pageId)}`
}

type HrefOf = (pageId: string) => Promise<string | null>

/** Rewrite CMS links (sili:page/<id>) to reader URLs; pages without one become plain text. */
async function relink(hrefOf: HrefOf, html: string) {
  const ids = [...new Set([...html.matchAll(/href="sili:page\/([^"]+)"/g)].map(m => m[1]))]
  const href = new Map<string, string | null>()
  for (const id of ids) href.set(id, await hrefOf(id))
  return html.replace(/<a href="sili:page\/([^"]+)"([^>]*)>([\s\S]*?)<\/a>/g, (_, id, rest, inner) =>
    href.get(id) ? `<a href="${esc(href.get(id))}"${rest}>${inner}</a>` : `<span class="page-mention-hidden">${inner}</span>`)
}

/** A /files URL's thumbnail; anything else (an external image) as it is. */
const thumb = (url: string, w: ThumbWidth) => /\/files\/[0-9A-Z]+$/.test(url) ? `${url}?w=${w}` : url

function cell(v: unknown, links: Map<string, string>): string {
  if (v === null || v === undefined || v === '') return ''
  if (Array.isArray(v)) return v.map(x => cell(x, links)).filter(Boolean).join('、')
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    if ('url' in o && typeof o.url === 'string') return /\.(png|jpe?g|gif|webp|svg|avif)(\?|$)/i.test(String(o.name ?? o.url)) || String(o.mime ?? '').startsWith('image/') ? `<img src="${esc(thumb(o.url, 320))}" alt="" class="cell-img">` : `<a href="${esc(o.url)}">${esc(o.name ?? '文件')}</a>`
    if ('title' in o && 'id' in o) return links.get(String(o.id)) ? `<a href="${esc(links.get(String(o.id)))}">${esc(o.title)}</a>` : esc(o.title)
    if ('start' in o) return esc(o.end ? `${o.start} → ${o.end}` : o.start)
  }
  if (typeof v === 'boolean') return v ? '✓' : ''
  return esc(v)
}

/** A collection view rendered as static HTML, public members only. */
async function renderView(db: DB, hrefOf: HrefOf, collectionId: string, view: ViewDef | undefined) {
  const col = await loadPage(db, collectionId)
  const schema: CollectionSchema = col.slots.schema ?? { properties: [] }
  const v = view ?? col.slots.views?.[0]
  const rows = applyView(await collectionRows(db, collectionId, { publicOnly: true }), schema, v)
  const readable = new Map((await cmsCollection(db, collectionId, '').catch(() => ({ pages: [] as { id: string, properties: Record<string, unknown> }[] }))).pages.map(p => [p.id, p.properties]))
  const links = new Map<string, string>()
  for (const r of rows) { const h = await hrefOf(r.id); if (h) links.set(r.id, h) }
  const defs = (v?.columns ?? []).map(id => schema.properties.find(p => p.id === id)).filter((d): d is NonNullable<typeof d> => !!d && !d.internal)
  if (v?.type === 'gallery') {
    return `<div class="site-gallery">${rows.map(r => {
      const pageCover = typeof r.props[SYS.cover] === 'string' ? r.props[SYS.cover] as string : ''
      const cover = v.cover === COVER_FROM_BODY ? (r.coverFile ? fileUrl(r.coverFile, 800) : '')
        : v.cover === COVER_FROM_PAGE ? (pageCover && isImageRef(pageCover) ? refUrl(pageCover, id => fileUrl(id, 800)) : '')
        : v.cover ? ((r.props[v.cover] as string[] | undefined)?.[0] ? fileUrl((r.props[v.cover] as string[])[0], 800) : '') : ''
      const props = readable.get(r.id) ?? {}
      return `<a class="site-card"${links.get(r.id) ? ` href="${esc(links.get(r.id))}"` : ''}><span class="site-card-cover">${cover ? `<img src="${esc(cover)}" alt="" loading="lazy">` : ''}</span><span class="site-card-title">${esc(r.title || '未命名')}</span>${defs.slice(0, 3).map(d => `<span class="site-card-prop">${cell(props[d.name], links)}</span>`).join('')}</a>`
    }).join('')}</div>`
  }
  return `<div class="site-table"><table><thead><tr><th>标题</th>${defs.map(d => `<th>${esc(d.name)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => {
    const props = readable.get(r.id) ?? {}
    return `<tr><td>${links.get(r.id) ? `<a href="${esc(links.get(r.id))}">${esc(r.title || '未命名')}</a>` : esc(r.title || '未命名')}</td>${defs.map(d => `<td>${cell(props[d.name], links)}</td>`).join('')}</tr>`
  }).join('')}</tbody></table></div>`
}

const ENHANCE = `<script type="module">
for (const g of document.querySelectorAll('.tabs')) {
  const tabs = [...g.children].filter(c => c.classList.contains('tab')); if (!tabs.length) continue
  const bar = document.createElement('div'); bar.className = 'tab-bar'
  const pick = i => tabs.forEach((t, j) => { t.hidden = i !== j; bar.children[j]?.classList.toggle('active', i === j) })
  tabs.forEach((t, i) => { const h = t.querySelector(':scope > .tab-title'); const b = document.createElement('button'); b.type = 'button'; b.textContent = h?.textContent?.trim() || '标签 ' + (i + 1); b.onclick = () => pick(i); bar.appendChild(b); h?.remove() })
  g.insertBefore(bar, g.firstChild); g.classList.add('tabs-live'); pick(0)
}
const codes = [...document.querySelectorAll('pre > code[class*="language-"]')]
const mermaid = codes.filter(c => c.className.includes('language-mermaid'))
if (mermaid.length) import('https://cdn.jsdelivr.net/npm/pele@1/+esm').then(({ mount }) => mermaid.forEach(c => { const f = document.createElement('figure'); f.className = 'diagram'; const d = document.createElement('div'); f.appendChild(d); c.parentElement.replaceWith(f); try { mount(d, c.textContent) } catch { f.replaceWith(c.parentElement) } })).catch(() => {})
const rest = codes.filter(c => !c.className.includes('language-mermaid'))
// Body images open their original full screen; any click or Esc closes it. The thumbnail shows until it loads.
document.addEventListener('click', e => {
  const img = e.target.closest?.('article img[data-full]'); if (!img || img.closest('a')) return
  const box = document.createElement('div'); box.className = 'lightbox'
  const big = new Image(); big.alt = img.alt; big.src = img.currentSrc || img.src; box.appendChild(big)
  const full = new Image(); full.onload = () => { big.src = full.src }; full.src = img.dataset.full
  const key = k => { if (k.key === 'Escape') close() }
  const close = () => { box.remove(); removeEventListener('keydown', key) }
  box.onclick = close; addEventListener('keydown', key); document.body.appendChild(box)
})
if (rest.length) import('https://esm.sh/shiki@4').then(async ({ codeToHtml, bundledLanguages }) => { for (const c of rest) { const lang = /language-([\\w+#-]+)/.exec(c.className)?.[1]; if (!lang || !(lang in bundledLanguages)) continue; const tpl = document.createElement('template'); tpl.innerHTML = await codeToHtml(c.textContent, { lang, themes: { light: 'github-light', dark: 'github-dark' }, defaultColor: false }); const out = tpl.content.firstElementChild; if (c.dataset.title) out.dataset.title = c.dataset.title; c.parentElement.replaceWith(out) } }).catch(() => {})
</script>`

const SITE_CSS = `body{background:var(--paper);color:var(--ink);margin:0}
.lightbox{position:fixed;inset:0;z-index:50;background:rgba(0,0,0,.85);display:flex;align-items:center;justify-content:center;cursor:zoom-out;animation:lightbox-in .15s ease-out}.lightbox img{max-width:96vw;max-height:96vh;object-fit:contain}@keyframes lightbox-in{from{opacity:0}}@media (prefers-reduced-motion:reduce){.lightbox{animation:none}}
.site{max-width:46rem;margin:0 auto;padding:1.5rem 1.25rem 5rem}
.site-crumbs{font:13px var(--font-sans);color:var(--muted);margin-bottom:2rem}.site-crumbs a{color:inherit;text-decoration:none}.site-crumbs a:hover{color:var(--ink)}
.site-cover{height:14rem;overflow:hidden;background:var(--sunken)}.site-cover img{width:100%;height:100%;object-fit:cover}
.site-icon{font-size:3rem;line-height:1;margin-bottom:.5rem}.site-icon img{width:3.5rem;height:3.5rem;object-fit:contain}
.site h1.site-title{font-family:var(--font-body);font-size:2.1rem;margin:0 0 1rem;font-weight:600}
.site-props{display:grid;grid-template-columns:8rem 1fr;gap:.35rem .75rem;font:14px var(--font-sans);border-block:1px solid var(--line);padding:.75rem 0;margin-bottom:2rem}.site-props dt{color:var(--muted)}.site-props dd{margin:0}
.site-section{margin-top:3rem;font:13px var(--font-sans);color:var(--muted)}.site-section ul{list-style:none;padding:0;margin:.5rem 0 0}.site-section li{margin:.25rem 0}.site-section a{color:var(--accent);text-decoration:none}
.site-table{overflow-x:auto;font-family:var(--font-sans)}.site-table table{width:100%;border-collapse:collapse;font-size:14px}.site-table th,.site-table td{text-align:left;padding:.4rem .6rem;border-bottom:1px solid var(--line);white-space:nowrap}.site-table th{color:var(--muted);font-weight:400}.cell-img{height:1.5rem;width:auto;border-radius:3px;margin:0}
.site-gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(10rem,1fr));gap:.75rem;font-family:var(--font-sans)}.site-card{display:flex;flex-direction:column;border:1px solid var(--line);border-radius:8px;overflow:hidden;text-decoration:none;color:var(--ink);background:var(--surface)}.site-card-cover{aspect-ratio:4/5;background:var(--sunken)}.site-card-cover img{width:100%;height:100%;object-fit:cover;object-position:top;margin:0;border-radius:0;max-height:none}.site-card-title{padding:.5rem .6rem .2rem;font-size:14px;font-weight:500}.site-card-prop{padding:0 .6rem .3rem;font-size:12px;color:var(--ink-soft)}
.site-foot{margin-top:4rem;font:12px var(--font-sans);color:var(--muted)}`

export async function renderSitePage(db: DB, assets: Fetcher, url: URL, spaceSeg: string, pageSeg: string | undefined): Promise<Response> {
  const space = await resolveSpace(db, spaceSeg)
  if (!space) throw new HttpError(404, 'Not found')
  // Page segment: a slug in this workspace (aliases redirect to the canonical one) or a page id.
  let pageId = space.homeId
  if (pageSeg) {
    const [hit] = await db.select({ pageId: t.pageSlug.pageId, position: t.pageSlug.position }).from(t.pageSlug)
      .where(and(eq(t.pageSlug.rootId, space.rootId), eq(t.pageSlug.slug, pageSeg)))
    if (hit && hit.position > 0) return Response.redirect(new URL(await pageHref(db, space, hit.pageId), url).toString(), 301)
    pageId = hit?.pageId ?? pageSeg
    if (await rootOf(db, pageId) !== space.rootId) throw new HttpError(404, 'Not found')
  }
  const [meta] = await db.select({ visibility: t.page.visibility, deletedAt: t.page.deletedAt }).from(t.page).where(eq(t.page.id, pageId))
  if (!meta || meta.deletedAt || meta.visibility !== 'public') throw new HttpError(404, 'Not found')
  const slug = slugsOf((await loadPage(db, pageId)).slots.props ?? {})[0]
  return renderPage(db, assets, url, pageId, {
    // The CMS already hides non-public targets; here only other workspaces are cut.
    hrefOf: async id => await rootOf(db, id) === space.rootId ? pageHref(db, space, id) : null,
    siteTitle: space.title, home: `/s/${encodeURIComponent(space.seg)}`,
    index: !!space.settings.index,
    canonical: space.settings.canonical && slug ? space.settings.canonical.replace('{slug}', encodeURIComponent(slug)) : null,
  })
}

/** Site URL of a page if it is public in a workspace whose site is on; used where nothing else applies. */
async function publicSiteHref(db: DB, id: string) {
  const [p] = await db.select({ visibility: t.page.visibility, deletedAt: t.page.deletedAt }).from(t.page).where(eq(t.page.id, id))
  if (!p || p.deletedAt || p.visibility !== 'public') return null
  const space = await resolveSpace(db, await rootOf(db, id))
  return space ? pageHref(db, space, id) : null
}

/** A shared page: readable by anyone holding the token, whatever its visibility. Never indexed. */
export async function renderSharedPage(db: DB, assets: Fetcher, url: URL, token: string): Promise<Response> {
  const [share] = await db.select().from(t.shareLink).where(eq(t.shareLink.token, token))
  const [meta] = share ? await db.select({ deletedAt: t.page.deletedAt }).from(t.page).where(eq(t.page.id, share.pageId)) : []
  if (!share || !meta || meta.deletedAt) throw new HttpError(404, 'Not found')
  const [root] = await db.select({ title: t.page.title }).from(t.page).where(eq(t.page.id, await rootOf(db, share.pageId)))
  return renderPage(db, assets, url, share.pageId, { hrefOf: id => publicSiteHref(db, id), siteTitle: root?.title ?? '', home: null, index: false, canonical: null, force: true })
}

interface RenderMode { hrefOf: HrefOf, siteTitle: string, home: string | null, index: boolean, canonical: string | null, /** render even if not public (share links) */ force?: boolean }

async function renderPage(db: DB, assets: Fetcher, url: URL, pageId: string, mode: RenderMode): Promise<Response> {
  const [meta] = await db.select({ latestRevId: t.page.latestRevId, kind: t.page.kind }).from(t.page).where(eq(t.page.id, pageId))

  const page = await cmsPage(db, pageId, url.origin, { force: mode.force, html: true })
  let body = await relink(mode.hrefOf, page.html ?? '')
  // Embedded views become static tables / galleries.
  for (const m of [...body.matchAll(/<div class="view-embed" data-view-id="([^"]+)"><\/div>/g)]) {
    const colId = await findViewCollection(db, m[1])
    const col = colId ? await loadPage(db, colId) : null
    body = body.replace(m[0], col && (col.page.visibility === 'public' || mode.force) ? await renderView(db, mode.hrefOf, colId!, col.slots.views?.find(v => v.id === m[1])) : '')
  }
  if (meta.kind === 'collection') body += await renderView(db, mode.hrefOf, pageId, undefined)

  const crumbs: string[] = []
  for (let cur = (await db.select({ p: t.page.parentId }).from(t.page).where(eq(t.page.id, pageId)))[0]?.p; cur;) {
    const [p] = await db.select({ id: t.page.id, title: t.page.title, parentId: t.page.parentId, visibility: t.page.visibility }).from(t.page).where(eq(t.page.id, cur))
    if (!p) break
    const h = p.visibility === 'public' ? await mode.hrefOf(p.id) : null
    crumbs.unshift(h ? `<a href="${esc(h)}">${esc(p.title || '未命名')}</a>` : p.visibility === 'public' ? esc(p.title || '未命名') : '…')
    cur = p.parentId
  }
  const linked = async (items: { id: string, title: string }[]) => (await Promise.all(items.map(async i => { const h = await mode.hrefOf(i.id); return h ? `<li><a href="${esc(h)}">${esc(i.title || '未命名')}</a></li>` : '' }))).filter(Boolean)
  const childLinks = await linked(page.children)
  const back = await linked((page.backlinks as ({ id: string, title: string } | null)[]).filter((b): b is { id: string, title: string } => !!b))
  const propsHtml = Object.entries(page.properties).filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && !v.length))
  const relLinks = new Map<string, string>()
  for (const [, v] of propsHtml) for (const x of (Array.isArray(v) ? v : [v])) if (x && typeof x === 'object' && 'id' in x) { const h = await mode.hrefOf(String((x as { id: string }).id)); if (h) relLinks.set(String((x as { id: string }).id), h) }

  const icon = page.icon ? (page.icon.type === 'emoji' ? esc(page.icon.value) : `<img src="${esc(thumb(page.icon.url, 320))}" alt="">`) : ''
  const description = page.markdown.replace(/[#>*_`~:[\]{}()!|-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160)
  const css = await stylesheetHref(assets, url.origin)
  // The owner's body font choice (not a reader's custom font, which lives in their browser) applies here too.
  const { font } = await readPrefs(db)
  const html = `<!doctype html><html lang="zh-CN" style="--body-font: var(--font-${font})"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(page.title || '未命名')}${mode.siteTitle ? ` · ${esc(mode.siteTitle)}` : ''}</title>
<meta name="description" content="${esc(description)}">
${mode.index ? '' : '<meta name="robots" content="noindex, nofollow">'}
${mode.canonical ? `<link rel="canonical" href="${esc(mode.canonical)}">` : ''}
<meta property="og:title" content="${esc(page.title)}">${page.cover ? `<meta property="og:image" content="${esc(page.cover)}">` : ''}
<link rel="stylesheet" href="${esc(css)}"><style>${SITE_CSS}</style></head><body>
${page.cover ? `<div class="site-cover"><img src="${esc(thumb(page.cover, 1600))}" alt="" style="object-position:center ${(1 - (page.coverPosition ?? 0.5)) * 100}%"></div>` : ''}
<main class="site">
<nav class="site-crumbs">${[mode.home ? `<a href="${esc(mode.home)}">${esc(mode.siteTitle)}</a>` : esc(mode.siteTitle), ...crumbs.slice(1)].filter(Boolean).join(' / ')}</nav>
${icon ? `<div class="site-icon">${icon}</div>` : ''}<h1 class="site-title">${esc(page.title || '未命名')}</h1>
${propsHtml.length ? `<dl class="site-props">${propsHtml.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${cell(v, relLinks)}</dd>`).join('')}</dl>` : ''}
<article class="prose prose-sili max-w-none">${body}</article>
${childLinks.length ? `<section class="site-section">子页面<ul>${childLinks.join('')}</ul></section>` : ''}
${back.length ? `<section class="site-section">引用这一页的页面<ul>${back.join('')}</ul></section>` : ''}
<footer class="site-foot">${esc(mode.siteTitle)}</footer>
</main>${ENHANCE}</body></html>`
  const res = new Response(html, { headers: {
    'content-type': 'text/html; charset=utf-8',
    // Browsers revalidate quickly; the edge cache (see cache.ts) carries the load.
    'cache-control': `${mode.force ? 'private' : 'public'}, max-age=${CACHE_SECONDS}`,
    ...(mode.index ? {} : { 'x-robots-tag': 'noindex, nofollow' }),
  } })
  return res
}

export async function renderSitemap(db: DB, url: URL, spaceSeg: string): Promise<Response> {
  const space = await resolveSpace(db, spaceSeg)
  if (!space || !space.settings.index) throw new HttpError(404, 'Not found')
  const pages = await db.select({ id: t.page.id, updatedAt: t.page.updatedAt }).from(t.page).where(and(eq(t.page.visibility, 'public'), isNull(t.page.deletedAt)))
  const mine: string[] = []
  for (const p of pages) if (await rootOf(db, p.id) === space.rootId) mine.push(`<url><loc>${esc(new URL(await pageHref(db, space, p.id), url).toString())}</loc><lastmod>${new Date(p.updatedAt).toISOString()}</lastmod></url>`)
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${mine.join('')}</urlset>`, { headers: { 'content-type': 'application/xml' } })
}

// ---- workspace aliases ----

export async function getAlias(db: DB, rootId: string) {
  const [row] = await db.select({ alias: t.workspaceAlias.alias }).from(t.workspaceAlias).where(eq(t.workspaceAlias.rootId, rootId))
  return { alias: row?.alias ?? null }
}

/** Claim or change a workspace's alias; first come, first served. Changing releases the old one. */
export async function setAlias(db: DB, rootId: string, raw: string) {
  const alias = raw.trim().toLowerCase()
  const problem = aliasProblem(alias)
  if (problem) throw new HttpError(400, problem)
  const [root] = await db.select({ parentId: t.page.parentId, deletedAt: t.page.deletedAt }).from(t.page).where(eq(t.page.id, rootId))
  if (!root || root.parentId || root.deletedAt) throw new HttpError(400, '只有工作区（顶层页面）可以设置别名')
  const [taken] = await db.select({ rootId: t.workspaceAlias.rootId }).from(t.workspaceAlias).where(eq(t.workspaceAlias.alias, alias))
  if (taken && taken.rootId !== rootId) throw new HttpError(409, `别名「${alias}」已被占用`)
  await db.batch([
    db.delete(t.workspaceAlias).where(eq(t.workspaceAlias.rootId, rootId)),
    db.insert(t.workspaceAlias).values({ alias, rootId, createdAt: Date.now() }),
  ])
  await bumpEpoch(db)
  return { alias }
}

export async function releaseAlias(db: DB, rootId: string) {
  await db.delete(t.workspaceAlias).where(eq(t.workspaceAlias.rootId, rootId))
  await bumpEpoch(db)
  return { alias: null }
}
