// Usage: bunx tsx scripts/wordpress/convert.ts <dump.sql | export.xml> <bundle.json> [--uploads=<wp-content/uploads dir>] [--prefix=wp_]
//
// WordPress database dump (mysqldump) or WXR export (Tools → Export) → import bundle, uploaded with scripts/notion/upload.ts like a Notion one.
// The site becomes a root page; its posts a collection「文章」under it, its pages ordinary pages under it. Bodies
// (Gutenberg or classic) become Myosotis markdown. Nothing is dropped silently: what is unwrapped, dropped or left
// unmapped is counted in the report. See docs/specs/2026-12-03-wordpress-import.md.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fromHtml } from 'hast-util-from-html'
import type { Element, ElementContent, Root, RootContent } from 'hast'
import { ulid } from 'ulid'
import { container, derivedSid, escapeText, indent, mdUrl, mimeOf, short, wrap, type BundleFile, type BundlePage } from '../../src/shared/notion/html'
import { SYS, type DateValue, type PropertyDef, type Props, type SelectOption, type ViewDef } from '../../src/shared/model'
import { readDump, type Row } from './sql'
import { isWxr, readWxr } from './wxr'

const args = process.argv.slice(2)
const positional = args.filter(a => !a.startsWith('--'))
const flag = (name: string) => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const [dumpPath, outPath] = positional
if (!dumpPath || !outPath) {
  console.error('usage: convert.ts <dump.sql | export.xml> <bundle.json> [--uploads=<dir>] [--prefix=wp_]')
  process.exit(1)
}
const uploadsDir = flag('uploads') ? resolve(flag('uploads')!) : null

// ---------- report ----------
const report = {
  posts: 0, pages: 0, files: 0,
  /** Post types and statuses not imported, as `type/status`. */
  skipped: {} as Record<string, number>,
  /** Containers whose content was kept without the element itself, by tag. */
  unwrapped: {} as Record<string, number>,
  /** Elements and blocks dropped with their content. */
  dropped: {} as Record<string, number>,
  /** Shortcodes left as written, by name. */
  shortcodes: {} as Record<string, number>,
  /** Links to the site that match no imported post or page. */
  unresolvedLinks: [] as string[],
  /** Uploads the uploads folder does not have (or no folder given); they keep their old URL. */
  missingFiles: [] as string[],
}
const count = (m: Record<string, number>, k: string) => { m[k] = (m[k] ?? 0) + 1 }

// ---------- tables ----------
const source = readFileSync(dumpPath, 'utf8')
const tables = isWxr(source) ? readWxr(source) : readDump(source)
const prefix = flag('prefix') ?? [...tables.keys()].find(t => t.endsWith('options') && tables.get(t)!.some(r => r.option_name === 'siteurl'))?.slice(0, -'options'.length)
if (prefix === undefined) throw new Error('no WordPress options table with siteurl found; pass --prefix=')
const table = (name: string): Row[] => tables.get(prefix + name) ?? []
const str = (v: unknown) => v === null || v === undefined ? '' : String(v)

const options = new Map(table('options').map(r => [str(r.option_name), str(r.option_value)]))
const home = (options.get('home') || options.get('siteurl') || '').replace(/\/$/, '')
const siteName = options.get('blogname') || '未命名站点'
const permalinkStructure = options.get('permalink_structure') ?? ''
if (!home) throw new Error('the dump has no home or siteurl option')

const users = new Map(table('users').map(u => [str(u.ID), str(u.display_name) || str(u.user_login)]))
const meta = new Map<string, Map<string, string>>()
for (const m of table('postmeta')) {
  const id = str(m.post_id)
  if (!meta.has(id)) meta.set(id, new Map())
  meta.get(id)!.set(str(m.meta_key), str(m.meta_value))
}

// Terms: categories (hierarchical, flattened to `parent/child`) and tags.
const termSlug = new Map(table('terms').map(t => [str(t.term_id), str(t.slug)]))
const termName = new Map(table('terms').map(t => [str(t.term_id), str(t.name)]))
const taxonomy = new Map(table('term_taxonomy').map(t => [str(t.term_taxonomy_id), { termId: str(t.term_id), taxonomy: str(t.taxonomy), parent: str(t.parent) }]))
const taxByTerm = new Map([...taxonomy.values()].map(t => [t.termId, t]))
function categoryPath(termId: string): string {
  const names: string[] = []
  for (let id = termId, guard = 0; id && id !== '0' && guard < 20; guard++) {
    names.unshift(termName.get(id) ?? id)
    id = taxByTerm.get(id)?.parent ?? ''
  }
  return names.join('/')
}
const termsOf = new Map<string, { categories: string[], tags: string[], firstCategory?: string }>()
for (const r of table('term_relationships')) {
  const tax = taxonomy.get(str(r.term_taxonomy_id))
  if (!tax) continue
  const id = str(r.object_id)
  if (!termsOf.has(id)) termsOf.set(id, { categories: [], tags: [] })
  if (tax.taxonomy === 'category') { termsOf.get(id)!.categories.push(categoryPath(tax.termId)); termsOf.get(id)!.firstCategory ??= tax.termId }
  else if (tax.taxonomy === 'post_tag') termsOf.get(id)!.tags.push(termName.get(tax.termId) ?? tax.termId)
}

// ---------- which posts ----------
const STATUS: Record<string, string> = { publish: '已发布', draft: '草稿', pending: '待审', private: '私密', future: '定时' }
const allPosts = table('posts')
const byWpId = new Map(allPosts.map(p => [str(p.ID), p]))
const imported = allPosts.filter(p => {
  const type = str(p.post_type), status = str(p.post_status)
  if ((type === 'post' || type === 'page') && STATUS[status]) return true
  if (type !== 'revision' && type !== 'attachment' && status !== 'inherit') count(report.skipped, `${type}/${status}`)
  return false
})
const siteKey = `wordpress:${home}`
const pageId = (wpId: string) => derivedSid(`${siteKey}#${wpId}`)
const rootId = derivedSid(siteKey)
const collectionId = derivedSid(`${siteKey}/posts`)
const importedIds = new Set(imported.map(p => str(p.ID)))

// ---------- permalinks and the site's own URLs ----------
const pad = (n: number) => String(n).padStart(2, '0')
function permalinkPath(p: Row): string {
  const id = str(p.ID)
  // WXR states each permalink; a dump only has the structure to rebuild it from.
  if (p.link) { const u = new URL(str(p.link)); return u.pathname.slice(new URL(home).pathname.replace(/\/$/, '').length) + u.search }
  if (str(p.post_type) === 'page') {
    if (str(p.post_status) !== 'publish' || !permalinkStructure) return `/?page_id=${id}`
    const slugs: string[] = []
    for (let cur: Row | undefined = p, guard = 0; cur && guard < 20; cur = byWpId.get(str(cur.post_parent)), guard++) slugs.unshift(str(cur.post_name))
    return '/' + slugs.join('/') + '/'
  }
  if (str(p.post_status) !== 'publish' || !permalinkStructure) return `/?p=${id}`
  const d = new Date(str(p.post_date).replace(' ', 'T') + 'Z')
  const catSlugs: string[] = []
  for (let tid = termsOf.get(id)?.firstCategory ?? '', guard = 0; tid && tid !== '0' && guard < 20; guard++) { catSlugs.unshift(termSlug.get(tid) ?? tid); tid = taxByTerm.get(tid)?.parent ?? '' }
  return permalinkStructure
    .replace('%year%', String(d.getUTCFullYear())).replace('%monthnum%', pad(d.getUTCMonth() + 1)).replace('%day%', pad(d.getUTCDate()))
    .replace('%hour%', pad(d.getUTCHours())).replace('%minute%', pad(d.getUTCMinutes())).replace('%second%', pad(d.getUTCSeconds()))
    .replace('%postname%', str(p.post_name)).replace('%post_id%', id).replace('%category%', catSlugs.join('/') || 'uncategorized')
    .replace('%author%', str(p.post_author))
}
const decode = (s: string) => { try { return decodeURIComponent(s) } catch { return s } }
const normPath = (path: string) => decode(path).replace(/\/+$/, '') || '/'

// The site was reachable under other hosts and base paths (an IP, a /blog folder); guids remember them.
const hosts = new Set<string>()
const bases = new Set<string>([''])
for (const u of [home, options.get('siteurl') ?? '', ...allPosts.map(p => str(p.guid))]) {
  let url: URL
  try { url = new URL(u) } catch { continue }
  hosts.add(url.host)
  const at = url.pathname.indexOf('/wp-content/')
  bases.add((at >= 0 ? url.pathname.slice(0, at) : url.search ? url.pathname : url.pathname).replace(/\/+$/, ''))
}
const sortedBases = [...bases].sort((a, b) => b.length - a.length)

const byPermalink = new Map<string, string>()
const byGuid = new Map<string, string>()
for (const p of imported) {
  byPermalink.set(normPath(permalinkPath(p)), str(p.ID))
  byGuid.set(str(p.guid), str(p.ID))
}

type Target = { page: string } | { upload: string } | { external: string } | { unresolved: string }
function siteTarget(href: string): Target {
  if (byGuid.has(href)) return { page: byGuid.get(href)! }
  let url: URL
  try { url = new URL(href, home + '/') } catch { return { external: href } }
  if (!hosts.has(url.host) || !/^https?:$/.test(url.protocol)) return { external: href }
  const base = sortedBases.find(b => url.pathname === b || url.pathname.startsWith(b + '/')) ?? ''
  // PATHINFO permalinks (`/index.php/2019/12/…`) name the same post as the pretty ones.
  const rel = url.pathname.slice(base.length).replace(/^\/index\.php(?=\/)/, '') || '/'
  const up = rel.indexOf('/wp-content/uploads/')
  if (up >= 0) return { upload: decode(rel.slice(up + '/wp-content/uploads/'.length)) }
  const q = url.searchParams.get('p') ?? url.searchParams.get('page_id')
  if (q && importedIds.has(q)) return { page: q }
  const hit = byPermalink.get(normPath(rel))
  if (hit) return { page: hit }
  if (rel === '/' && !url.search) return { external: href }
  return { unresolved: href }
}

// ---------- files ----------
const files = new Map<string, BundleFile>()
/** An upload path → `file:<key>`, preferring the original over a `-<w>x<h>` resized copy. Null when not on disk. */
function uploadRef(rel: string): string | null {
  if (!uploadsDir) return null
  const original = rel.replace(/-\d+x\d+(\.[A-Za-z0-9]+)$/, '$1')
  const chosen = [original, rel].find(r => existsSync(join(uploadsDir, r)))
  if (!chosen) return null
  if (!files.has(chosen)) files.set(chosen, { key: 'fk_' + short('wp-upload/' + chosen), path: join(uploadsDir, chosen), name: basename(chosen), mime: mimeOf(chosen) })
  return `file:${files.get(chosen)!.key}`
}
function linkUrl(href: string): string {
  const t = siteTarget(href)
  if ('page' in t) return `page:${pageId(t.page)}`
  if ('upload' in t) {
    const ref = uploadRef(t.upload)
    if (!ref) report.missingFiles.push(t.upload)
    return ref ?? href
  }
  if ('unresolved' in t) report.unresolvedLinks.push(href)
  return href
}

// ---------- body: HTML → markdown ----------
const isEl = (n: RootContent | ElementContent | undefined, tag?: string): n is Element =>
  !!n && n.type === 'element' && (!tag || n.tagName === tag)
const classes = (el: Element): string[] => (el.properties.className as string[] | undefined) ?? []
const attrOf = (el: Element, name: string) => { const v = el.properties[name]; return v === undefined || v === null || v === false ? '' : Array.isArray(v) ? v.join(' ') : String(v) }
function textOf(n: ElementContent | Root): string {
  if (n.type === 'text') return n.value
  if (isEl(n as ElementContent, 'br')) return '\n'
  if (n.type !== 'element' && n.type !== 'root') return ''
  return (n.children as ElementContent[]).map(textOf).join('')
}
const BLOCK = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'blockquote', 'pre', 'hr', 'figure', 'table', 'iframe', 'div', 'section', 'center', 'article', 'header', 'footer', 'aside', 'nav', 'main', 'dl', 'details', 'video', 'audio'])
const DROP = new Set(['script', 'style', 'form', 'noscript', 'input', 'button', 'select', 'textarea', 'svg', 'object', 'embed'])
const INLINE_HTML = new Set(['u', 'sup', 'sub', 'kbd', 'mark', 'ruby', 'rt', 'rp'])
const QUIET_INLINE = new Set(['span', 'font', 'small', 'big', 'abbr', 'cite', 'label', 'time', 'bdi', 'q', 'ins'])
/** Dynamic Gutenberg blocks render from the database at view time; their saved HTML is empty or stale. */
const DYNAMIC_BLOCK = /<!--\s*wp:(search|latest-posts|latest-comments|archives|categories|calendar|tag-cloud|rss|page-list|navigation|query|loginout)\b[^>]*?(?:\/-->|-->[\s\S]*?<!--\s*\/wp:\1\s*-->)/g

const imageMd = (alt: string, src: string) => `![${escapeText(alt)}](${mdUrl(src)})`
function imageSrc(src: string): string {
  if (!src) return src
  return linkUrl(src.startsWith('//') ? 'https:' + src : src)
}

interface Ctx { notes: string[], table?: boolean }

function inline(nodes: ElementContent[], ctx: Ctx): string {
  let out = ''
  for (const n of nodes) {
    if (n.type === 'text') { out += escapeText(n.value.replace(/[ \t\r\n]+/g, ' ')); continue }
    if (!isEl(n)) continue
    const tag = n.tagName
    const inner = () => inline(n.children, ctx)
    if (tag === 'br') out += ctx.table ? '<br>' : '\\\n'
    else if (tag === 'strong' || tag === 'b') out += wrap(inner(), '**', 'strong')
    // Icon fonts (Material Icons, Font Awesome…) write the icon's name as text; it means nothing without the theme.
    else if (tag === 'i' && classes(n).some(c => /icon|^fa[srlbd]?$|^fa-/.test(c))) count(report.dropped, `i.${classes(n)[0]}`)
    else if (tag === 'em' || tag === 'i') out += wrap(inner(), '*', 'em')
    else if (tag === 's' || tag === 'del' || tag === 'strike') out += wrap(inner(), '~~', 'del')
    else if (INLINE_HTML.has(tag)) out += `<${tag}>${inner()}</${tag}>`
    else if (tag === 'code') {
      const t = textOf(n).replace(/\n/g, ' ')
      const run = Math.max(0, ...[...t.matchAll(/`+/g)].map(m => m[0].length))
      const fence = '`'.repeat(run + 1)
      out += t ? `${fence}${/^`|`$/.test(t) ? ` ${t} ` : t}${fence}` : ''
    } else if (tag === 'img') out += imageMd(attrOf(n, 'alt'), imageSrc(attrOf(n, 'src')))
    else if (tag === 'a') {
      const href = attrOf(n, 'href')
      const kids = n.children.filter(c => !(c.type === 'text' && !c.value.trim()))
      // A linked image that links to its own upload is just the image.
      if (kids.length === 1 && isEl(kids[0], 'img') && 'upload' in siteTarget(href)) { out += inline(kids, ctx); continue }
      const text = inner().trim() || escapeText(href)
      out += href ? `[${text}](${mdUrl(linkUrl(href))})` : text
    } else if (tag === 'myo-fn') out += `[^${attrOf(n, 'dataN')}]`
    else if (tag === 'iframe') out += `\n\n${embed(n)}\n\n`
    else if (DROP.has(tag)) count(report.dropped, tag)
    else {
      if (!QUIET_INLINE.has(tag)) count(report.unwrapped, tag)
      out += inner()
    }
  }
  return out
}

function embed(el: Element): string {
  let src = attrOf(el, 'src')
  if (src.startsWith('//')) src = 'https:' + src
  return `::embed{src="${src.replace(/"/g, '%22')}"}`
}

function fence(text: string, info = ''): string {
  const run = Math.max(2, ...[...text.matchAll(/`+/g)].map(m => m[0].length))
  const f = '`'.repeat(run + 1)
  return `${f}${info}\n${text.replace(/\n$/, '')}\n${f}`
}

function list(el: Element, ctx: Ctx): string {
  const ordered = el.tagName === 'ol'
  let n = Number(attrOf(el, 'start')) || 1
  const items: string[] = []
  for (const li of el.children) {
    if (!isEl(li, 'li')) continue
    const marker = ordered ? `${n++}. ` : '- '
    const body = blocks(li.children, ctx, '\n') || ''
    items.push(marker + indent(body, ' '.repeat(marker.length)).slice(marker.length))
  }
  return items.join('\n')
}

function gfmTable(el: Element, ctx: Ctx): string {
  const rows: string[][] = []
  const walkRows = (e: Element) => {
    for (const c of e.children) {
      if (!isEl(c)) continue
      if (c.tagName === 'tr') rows.push(c.children.filter(x => isEl(x, 'td') || isEl(x, 'th')).map(cell => inline(flatten(cell as Element), { ...ctx, table: true }).trim().replace(/\n/g, ' ')))
      else if (['thead', 'tbody', 'tfoot'].includes(c.tagName)) walkRows(c)
    }
  }
  walkRows(el)
  if (!rows.length) return ''
  const width = Math.max(...rows.map(r => r.length))
  const line = (r: string[]) => '| ' + Array.from({ length: width }, (_, i) => r[i] ?? '').join(' | ') + ' |'
  return [line(rows[0]), '|' + ' --- |'.repeat(width), ...rows.slice(1).map(line)].join('\n')
}
/** Cell content as inline nodes: block children (p, div) are joined with line breaks. */
function flatten(el: Element): ElementContent[] {
  const out: ElementContent[] = []
  for (const c of el.children) {
    if (isEl(c) && BLOCK.has(c.tagName)) { if (out.length) out.push({ type: 'element', tagName: 'br', properties: {}, children: [] }); out.push(...flatten(c)) }
    else out.push(c)
  }
  return out
}

function blocks(nodes: ElementContent[], ctx: Ctx, sep = '\n\n'): string {
  const out: string[] = []
  let run: ElementContent[] = []
  const flush = () => {
    const md = inline(run, ctx).replace(/^(\\\n|\s)+|(\\\n|\s)+$/g, '')
    if (md) out.push(md)
    run = []
  }
  for (const n of nodes) {
    if (n.type === 'comment') continue
    if (!isEl(n) || !(BLOCK.has(n.tagName) || DROP.has(n.tagName) || n.tagName === 'img' && nodes.every(x => !(x.type === 'text' && x.value.trim())))) { run.push(n); continue }
    flush()
    const md = block(n, ctx)
    if (md) out.push(md)
  }
  flush()
  return out.join(sep)
}

function block(el: Element, ctx: Ctx): string {
  const tag = el.tagName
  if (DROP.has(tag)) { count(report.dropped, tag); return '' }
  if (/^h[1-6]$/.test(tag)) { const t = inline(el.children, ctx).replace(/\\\n/g, ' ').trim(); return t ? '#'.repeat(Number(tag[1])) + ' ' + t : '' }
  switch (tag) {
    case 'p': return blocks(el.children, ctx)
    case 'ul': case 'ol': return list(el, ctx)
    case 'hr': return '---'
    case 'img': return imageMd(attrOf(el, 'alt'), imageSrc(attrOf(el, 'src')))
    case 'iframe': return embed(el)
    case 'table': return gfmTable(el, ctx)
    case 'pre': {
      const code = el.children.find(c => isEl(c, 'code')) as Element | undefined
      return fence(textOf(code ?? el))
    }
    case 'blockquote': {
      const cite = el.children.filter(c => isEl(c, 'cite')) as Element[]
      let body = blocks(el.children.filter(c => !isEl(c, 'cite')), ctx)
      for (const c of cite) { const t = inline(c.children, ctx).trim(); if (t) body += (body ? '\n\n' : '') + '—— ' + t }
      return body.split('\n').map(l => l ? '> ' + l : '>').join('\n')
    }
    case 'figure': {
      const caption = el.children.find(c => isEl(c, 'figcaption')) as Element | undefined
      const captionText = caption ? textOf(caption).trim() : ''
      const rest = el.children.filter(c => c !== caption)
      const img = rest.filter(c => isEl(c)).length === 1 ? findImg(rest) : undefined
      if (img) return imageMd(captionText || attrOf(img, 'alt'), imageSrc(attrOf(img, 'src')))
      const body = blocks(rest, ctx)
      return captionText ? body + '\n\n' + escapeText(captionText) : body
    }
    case 'details': {
      const summary = el.children.find(c => isEl(c, 'summary')) as Element | undefined
      return container('toggle', blocks(el.children.filter(c => c !== summary), ctx), { label: summary ? inline(summary.children, ctx).trim() : '' })
    }
    default:
      count(report.unwrapped, tag + (classes(el)[0] ? '.' + classes(el)[0] : ''))
      return blocks(el.children, ctx)
  }
}
function findImg(nodes: ElementContent[]): Element | undefined {
  for (const n of nodes) {
    if (!isEl(n)) continue
    if (n.tagName === 'img') return n
    if (['a', 'div', 'span'].includes(n.tagName)) { const f = findImg(n.children); if (f) return f }
  }
}

/** Classic-editor text: blank lines separate paragraphs, single newlines are line breaks (WordPress's wpautop). */
function autop(html: string): string {
  const blockStart = new RegExp(`^\\s*<(${[...BLOCK, 'li', 'dt', 'dd', 'tr', 'td', 'th', 'thead', 'tbody'].join('|')})[\\s>/]`, 'i')
  return html.replace(/\r\n/g, '\n').split(/\n\s*\n/).map(chunk =>
    blockStart.test(chunk) ? chunk : `<p>${chunk.trim().replace(/\n/g, '<br />\n')}</p>`).join('\n')
}

function convertBody(raw: string): string {
  let html = raw
  html = html.replace(DYNAMIC_BLOCK, (_m, name) => { count(report.dropped, `wp:${name}`); return '' })
  if (!/<!--\s*wp:/.test(html)) html = autop(html)
  const notes: string[] = []
  html = html.replace(/\[ref\]([\s\S]*?)\[\/ref\]/g, (_m, note) => { notes.push(note); return `<myo-fn data-n="${notes.length}"></myo-fn>` })
  for (const m of html.matchAll(/\[([A-Za-z][\w-]*)(?:\s[^\]]*)?\]/g)) count(report.shortcodes, m[1])
  const ctx: Ctx = { notes }
  const root = fromHtml(html, { fragment: true })
  let md = blocks(root.children as ElementContent[], ctx)
  if (notes.length) {
    md += '\n\n' + notes.map((note, i) => {
      const text = inline(fromHtml(note, { fragment: true }).children as ElementContent[], ctx).trim()
      return `[^${i + 1}]: ${text.replace(/\n/g, '\n    ')}`
    }).join('\n')
  }
  return md.replace(/\n{3,}/g, '\n\n').trim()
}

// ---------- pages ----------
const opt = (prop: string, name: string): SelectOption => ({ id: 'o_' + short(prop + '/' + name), name, color: 'gray' })
const P = { date: 'wp_date', status: 'wp_status', categories: 'wp_categories', tags: 'wp_tags', author: 'wp_author', url: 'wp_url' }
const posts = imported.filter(p => str(p.post_type) === 'post')
const wpPages = imported.filter(p => str(p.post_type) === 'page')
const uniq = (xs: string[]) => [...new Set(xs)].sort()
const schema: PropertyDef[] = [
  { id: P.date, name: '发布日期', type: 'date' },
  { id: P.status, name: '状态', type: 'select', options: uniq(posts.map(p => STATUS[str(p.post_status)])).map(n => opt(P.status, n)) },
  { id: P.categories, name: '分类', type: 'multi_select', options: uniq(posts.flatMap(p => termsOf.get(str(p.ID))?.categories ?? [])).map(n => opt(P.categories, n)) },
  { id: P.tags, name: '标签', type: 'multi_select', options: uniq(posts.flatMap(p => termsOf.get(str(p.ID))?.tags ?? [])).map(n => opt(P.tags, n)) },
  { id: P.author, name: '作者', type: 'select', options: uniq(posts.map(p => users.get(str(p.post_author)) ?? str(p.post_author))).map(n => opt(P.author, n)) },
  { id: P.url, name: '原链接', type: 'url' },
]
const view: ViewDef = {
  id: derivedSid(`${siteKey}/posts/view`), name: '全部文章', type: 'table', filters: [],
  sorts: [{ property: P.date, direction: 'desc' }], columns: [P.date, P.categories, P.tags, P.author, P.status],
}

function commonProps(p: Row): Props {
  const props: Props = {}
  const excerpt = str(p.post_excerpt).trim()
  if (excerpt) props[SYS.description] = excerpt.replace(/\s+/g, ' ')
  const thumb = meta.get(str(p.ID))?.get('_thumbnail_id')
  const file = thumb && meta.get(thumb)?.get('_wp_attached_file')
  if (file) {
    const ref = uploadRef(file)
    if (ref) props[SYS.cover] = ref
    else report.missingFiles.push(file)
  }
  return props
}

const out: BundlePage[] = []
const base = Date.now() - 10_000_000
out.push({ id: rootId, parentId: null, kind: 'page', title: siteName, main: '', props: options.get('blogdescription') ? { [SYS.description]: options.get('blogdescription')! } : {} })
out.push({ id: collectionId, parentId: rootId, kind: 'collection', title: '文章', main: '', schema: { properties: schema }, views: [view], sortKey: ulid(base) })

const byDate = (a: Row, b: Row) => str(a.post_date) < str(b.post_date) ? -1 : str(a.post_date) > str(b.post_date) ? 1 : Number(a.ID) - Number(b.ID)
posts.sort(byDate).forEach((p, i) => {
  const id = str(p.ID)
  const terms = termsOf.get(id) ?? { categories: [], tags: [] }
  // Date only: date properties are shown and edited as dates; a time would show as `…T21:27` and be cut on edit.
  const date: DateValue = { start: str(p.post_date).slice(0, 10) }
  out.push({
    id: pageId(id), parentId: collectionId, kind: 'page', title: str(p.post_title), main: convertBody(str(p.post_content)), sortKey: ulid(base + i),
    props: {
      ...commonProps(p),
      [P.date]: date,
      [P.status]: opt(P.status, STATUS[str(p.post_status)]).id,
      // Sorted: the source's row order differs between a dump and a WXR export of the same site.
      [P.categories]: uniq(terms.categories).map(c => opt(P.categories, c).id),
      [P.tags]: uniq(terms.tags).map(t => opt(P.tags, t).id),
      [P.author]: opt(P.author, users.get(str(p.post_author)) ?? str(p.post_author)).id,
      [P.url]: home + decode(permalinkPath(p)),
    },
  })
})
// Pages keep their tree; ones whose parent is not imported go under the root. Siblings by menu_order, then date.
const parentOf = (p: Row) => importedIds.has(str(p.post_parent)) && str(byWpId.get(str(p.post_parent))?.post_type) === 'page' ? pageId(str(p.post_parent)) : rootId
const pageOrder = (a: Row, b: Row) => Number(a.menu_order) - Number(b.menu_order) || byDate(a, b)
const visit = (parent: string) => {
  wpPages.filter(p => parentOf(p) === parent).sort(pageOrder).forEach((p, i) => {
    out.push({ id: pageId(str(p.ID)), parentId: parent, kind: 'page', title: str(p.post_title), main: convertBody(str(p.post_content)), props: commonProps(p), sortKey: ulid(base + 1 + i) })
    visit(pageId(str(p.ID)))
  })
}
visit(rootId)

report.posts = posts.length
report.pages = wpPages.length
report.files = files.size
writeFileSync(outPath, JSON.stringify({ pages: out, files: [...files.values()] }, null, 2))
console.log(JSON.stringify(report, null, 2))
