// WordPress WXR export → import bundle. Pure and environment-free: the admin's import tab runs it in the browser,
// scripts/wordpress/convert.ts in Node; both feed the same import API as the Notion migration.
//
// The site becomes a root page; its posts a collection「文章」under it, its pages ordinary pages under it. Bodies
// (Gutenberg or classic) become Myosotis markdown. Nothing is dropped silently: what is unwrapped, dropped or left
// unmapped is counted in the report. See docs/specs/2026-12-03-wordpress-import.md.
import { fromHtml } from 'hast-util-from-html'
import type { Element, ElementContent, Root, RootContent } from 'hast'
import { ulid } from 'ulid'
import { container, derivedSid, escapeLineStart, escapeText, indent, mdUrl, mimeOf, short, wrap, type BundleFile, type BundlePage } from '../notion/html'
import { SYS, type DateValue, type PropertyDef, type Props, type SelectOption, type ViewDef } from '../model'
import { UPLOAD } from '../file-ref'
import { readWxr, type WxrPost } from './wxr'

export interface WordpressReport {
  posts: number
  pages: number
  files: number
  /** Post types and statuses not imported, as `type/status`. */
  skipped: Record<string, number>
  /** Containers whose content was kept without the element itself, by tag and first class. */
  unwrapped: Record<string, number>
  /** Elements and blocks dropped with their content. */
  dropped: Record<string, number>
  /** Shortcodes left as written, by name. */
  shortcodes: Record<string, number>
  /** Links to the site that match no imported post or page. */
  unresolvedLinks: string[]
  /** Uploads not in the uploads folder (or no folder given); they keep their old URL. */
  missingFiles: string[]
}
/** `files[].path` is the file's path inside the uploads folder. */
export interface WordpressResult { pages: BundlePage[], files: BundleFile[], report: WordpressReport }

const STATUS: Record<string, string> = { publish: '已发布', draft: '草稿', pending: '待审', private: '私密', future: '定时' }
const P = { date: 'wp_date', status: 'wp_status', categories: 'wp_categories', tags: 'wp_tags', author: 'wp_author', url: 'wp_url' }

const BLOCK = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'blockquote', 'pre', 'hr', 'figure', 'table', 'iframe', 'div', 'section', 'center', 'article', 'header', 'footer', 'aside', 'nav', 'main', 'dl', 'details', 'video', 'audio'])
const DROP = new Set(['script', 'style', 'form', 'noscript', 'input', 'button', 'select', 'textarea', 'svg', 'object', 'embed'])
const INLINE_HTML = new Set(['u', 'sup', 'sub', 'kbd', 'mark', 'ruby', 'rt', 'rp'])
const QUIET_INLINE = new Set(['span', 'font', 'small', 'big', 'abbr', 'cite', 'label', 'time', 'bdi', 'q', 'ins'])
/** Dynamic Gutenberg blocks render from the database at view time; their saved HTML is empty or stale. */
const DYNAMIC_BLOCK = /<!--\s*wp:(search|latest-posts|latest-comments|archives|categories|calendar|tag-cloud|rss|page-list|navigation|query|loginout)\b[^>]*?(?:\/-->|-->[\s\S]*?<!--\s*\/wp:\1\s*-->)/g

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
const decode = (s: string) => { try { return decodeURIComponent(s) } catch { return s } }
const normPath = (path: string) => decode(path).replace(/\/+$/, '') || '/'
const count = (m: Record<string, number>, k: string) => { m[k] = (m[k] ?? 0) + 1 }
const uniq = (xs: string[]) => [...new Set(xs)].sort()
const opt = (prop: string, name: string): SelectOption => ({ id: 'o_' + short(prop + '/' + name), name, color: 'gray' })

function fence(text: string, info = ''): string {
  const run = Math.max(2, ...[...text.matchAll(/`+/g)].map(m => m[0].length))
  const f = '`'.repeat(run + 1)
  return `${f}${info}\n${text.replace(/\n$/, '')}\n${f}`
}
function embed(el: Element): string {
  let src = attrOf(el, 'src')
  if (src.startsWith('//')) src = 'https:' + src
  return `::embed{src="${src.replace(/"/g, '%22')}"}`
}
function findImg(nodes: ElementContent[]): Element | undefined {
  for (const n of nodes) {
    if (!isEl(n)) continue
    if (n.tagName === 'img') return n
    if (['a', 'div', 'span'].includes(n.tagName)) { const f = findImg(n.children); if (f) return f }
  }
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
/** Classic-editor text: blank lines separate paragraphs, single newlines are line breaks (WordPress's wpautop). */
function autop(html: string): string {
  const blockStart = new RegExp(`^\\s*<(${[...BLOCK, 'li', 'dt', 'dd', 'tr', 'td', 'th', 'thead', 'tbody'].join('|')})[\\s>/]`, 'i')
  return html.replace(/\r\n/g, '\n').split(/\n\s*\n/).map(chunk =>
    blockStart.test(chunk) ? chunk : `<p>${chunk.trim().replace(/\n/g, '<br />\n')}</p>`).join('\n')
}

/** `uploads`: every file path inside the site's uploads folder (`2019/12/a.png`), or null when there is none. */
export function convertWxr(xml: string, uploads: ReadonlySet<string> | null): WordpressResult {
  const site = readWxr(xml)
  const home = site.home
  if (!home) throw new Error('导出文件里没有站点地址')
  const report: WordpressReport = { posts: 0, pages: 0, files: 0, skipped: {}, unwrapped: {}, dropped: {}, shortcodes: {}, unresolvedLinks: [], missingFiles: [] }

  // ---------- which posts ----------
  const byId = new Map(site.posts.map(p => [p.id, p]))
  const imported = site.posts.filter(p => {
    if ((p.type === 'post' || p.type === 'page') && STATUS[p.status]) return true
    if (p.type !== 'revision' && p.type !== 'attachment' && p.status !== 'inherit') count(report.skipped, `${p.type}/${p.status}`)
    return false
  })
  const importedIds = new Set(imported.map(p => p.id))
  const siteKey = `wordpress:${home}`
  const pageId = (wpId: string) => derivedSid(`${siteKey}#${wpId}`)
  const rootId = derivedSid(siteKey)
  const collectionId = derivedSid(`${siteKey}/posts`)

  // Categories nest; they are flattened to `parent/child`.
  const categoryPath = (id: string): string => {
    const names: string[] = []
    for (let t = site.terms.get(id), guard = 0; t && guard < 20; t = t.parentId ? site.terms.get(t.parentId) : undefined, guard++) names.unshift(t.name)
    return names.join('/')
  }
  const categoriesOf = (p: WxrPost) => uniq(p.terms.filter(id => site.terms.get(id)?.taxonomy === 'category').map(categoryPath))
  const tagsOf = (p: WxrPost) => uniq(p.terms.filter(id => site.terms.get(id)?.taxonomy === 'post_tag').map(id => site.terms.get(id)!.name))
  const authorOf = (p: WxrPost) => site.authors.get(p.author) ?? p.author

  // ---------- the site's own URLs ----------
  // The site was reachable under other hosts and base paths (an IP, a /blog folder); guids remember them.
  const hosts = new Set<string>()
  const bases = new Set<string>([''])
  for (const u of [home, ...site.posts.map(p => p.guid)]) {
    let url: URL
    try { url = new URL(u) } catch { continue }
    hosts.add(url.host)
    const at = url.pathname.indexOf('/wp-content/')
    bases.add((at >= 0 ? url.pathname.slice(0, at) : url.pathname).replace(/\/+$/, ''))
  }
  const sortedBases = [...bases].sort((a, b) => b.length - a.length)
  /** A URL of the site → its path below the site's base, without `/index.php` (PATHINFO permalinks name the same post). */
  const sitePath = (url: URL) => {
    const base = sortedBases.find(b => url.pathname === b || url.pathname.startsWith(b + '/')) ?? ''
    return url.pathname.slice(base.length).replace(/^\/index\.php(?=\/)/, '') || '/'
  }
  const byPath = new Map<string, string>()
  const byGuid = new Map<string, string>()
  for (const p of imported) {
    try { const u = new URL(p.link); byPath.set(normPath(sitePath(u)) + u.search, p.id) } catch { /* no permalink */ }
    byGuid.set(p.guid, p.id)
  }

  type Target = { page: string } | { upload: string } | { external: string } | { unresolved: string }
  const siteTarget = (href: string): Target => {
    if (byGuid.has(href)) return { page: byGuid.get(href)! }
    let url: URL
    try { url = new URL(href, home + '/') } catch { return { external: href } }
    if (!hosts.has(url.host) || !/^https?:$/.test(url.protocol)) return { external: href }
    const rel = sitePath(url)
    const up = rel.indexOf('/wp-content/uploads/')
    if (up >= 0) return { upload: decode(rel.slice(up + '/wp-content/uploads/'.length)) }
    const q = url.searchParams.get('p') ?? url.searchParams.get('page_id')
    if (q && importedIds.has(q)) return { page: q }
    const hit = byPath.get(normPath(rel)) ?? byPath.get(normPath(rel) + url.search)
    if (hit) return { page: hit }
    if (rel === '/' && !url.search) return { external: href }
    return { unresolved: href }
  }

  // ---------- files ----------
  const files = new Map<string, BundleFile>()
  /** An upload path → `upload:<key>`, preferring the original over a `-<w>x<h>` resized copy. Null when not in the folder. */
  const uploadRef = (rel: string): string | null => {
    if (!uploads) return null
    const original = rel.replace(/-\d+x\d+(\.[A-Za-z0-9]+)$/, '$1')
    const chosen = [original, rel].find(r => uploads.has(r))
    if (!chosen) return null
    if (!files.has(chosen)) files.set(chosen, { key: 'fk_' + short('wp-upload/' + chosen), path: chosen, name: chosen.slice(chosen.lastIndexOf('/') + 1), mime: mimeOf(chosen) })
    return `${UPLOAD}${files.get(chosen)!.key}`
  }
  const linkUrl = (href: string): string => {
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
  const imageMd = (alt: string, src: string) => `![${escapeText(alt)}](${mdUrl(src ? linkUrl(src.startsWith('//') ? 'https:' + src : src) : src)})`

  // ---------- body: HTML → markdown ----------
  const inline = (nodes: ElementContent[], table = false): string => {
    let out = ''
    for (const n of nodes) {
      if (n.type === 'text') { out += escapeText(n.value.replace(/[ \t\r\n]+/g, ' ')); continue }
      if (!isEl(n)) continue
      const tag = n.tagName
      const inner = () => inline(n.children, table)
      if (tag === 'br') out += table ? '<br>' : '\\\n'
      else if (tag === 'strong' || tag === 'b') out += wrap(inner(), '**', 'strong')
      // Icon fonts (Material Icons, Font Awesome…) write the icon's name as text; it means nothing without the theme.
      else if (tag === 'i' && classes(n).some(c => /icon|^fa[srlbd]?$|^fa-/.test(c))) count(report.dropped, `i.${classes(n)[0]}`)
      else if (tag === 'em' || tag === 'i') out += wrap(inner(), '*', 'em')
      else if (tag === 's' || tag === 'del' || tag === 'strike') out += wrap(inner(), '~~', 'del')
      else if (INLINE_HTML.has(tag)) out += `<${tag}>${inner()}</${tag}>`
      else if (tag === 'code') {
        const t = textOf(n).replace(/\n/g, ' ')
        const f = '`'.repeat(Math.max(0, ...[...t.matchAll(/`+/g)].map(m => m[0].length)) + 1)
        out += t ? `${f}${/^`|`$/.test(t) ? ` ${t} ` : t}${f}` : ''
      } else if (tag === 'img') out += imageMd(attrOf(n, 'alt'), attrOf(n, 'src'))
      else if (tag === 'a') {
        const href = attrOf(n, 'href')
        const kids = n.children.filter(c => !(c.type === 'text' && !c.value.trim()))
        // A linked image that links to its own upload is just the image.
        if (kids.length === 1 && isEl(kids[0], 'img') && 'upload' in siteTarget(href)) { out += inline(kids, table); continue }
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

  const list = (el: Element): string => {
    const ordered = el.tagName === 'ol'
    let n = Number(attrOf(el, 'start')) || 1
    const items: string[] = []
    for (const li of el.children) {
      if (!isEl(li, 'li')) continue
      const marker = ordered ? `${n++}. ` : '- '
      items.push(marker + indent(blocks(li.children, '\n'), ' '.repeat(marker.length)).slice(marker.length))
    }
    return items.join('\n')
  }

  const gfmTable = (el: Element): string => {
    const rows: string[][] = []
    const walkRows = (e: Element) => {
      for (const c of e.children) {
        if (!isEl(c)) continue
        if (c.tagName === 'tr') rows.push(c.children.filter(x => isEl(x, 'td') || isEl(x, 'th')).map(cell => inline(flatten(cell as Element), true).trim().replace(/\n/g, ' ')))
        else if (['thead', 'tbody', 'tfoot'].includes(c.tagName)) walkRows(c)
      }
    }
    walkRows(el)
    if (!rows.length) return ''
    const width = Math.max(...rows.map(r => r.length))
    const line = (r: string[]) => '| ' + Array.from({ length: width }, (_, i) => r[i] ?? '').join(' | ') + ' |'
    return [line(rows[0]), '|' + ' --- |'.repeat(width), ...rows.slice(1).map(line)].join('\n')
  }

  const blocks = (nodes: ElementContent[], sep = '\n\n'): string => {
    const out: string[] = []
    let run: ElementContent[] = []
    const flush = () => {
      // A line after a hard break must not start a new block: ` 1) …` there would open a list, cut the paragraph
      // and leave the break's `\` as text. Text nodes are escaped on their own, so the indent hid the marker.
      const raw = inline(run).replace(/^(\\\n|\s)+|(\\\n|\s)+$/g, '')
      const md = escapeLineStart(raw.replace(/\\\n[ \t]+/g, '\\\n'), /(?<=\\\n)/g)
      if (md) out.push(md)
      run = []
    }
    for (const n of nodes) {
      if (n.type === 'comment') continue
      if (!isEl(n) || !(BLOCK.has(n.tagName) || DROP.has(n.tagName) || n.tagName === 'img' && nodes.every(x => !(x.type === 'text' && x.value.trim())))) { run.push(n); continue }
      flush()
      const md = block(n)
      if (md) out.push(md)
    }
    flush()
    return out.join(sep)
  }

  const block = (el: Element): string => {
    const tag = el.tagName
    if (DROP.has(tag)) { count(report.dropped, tag); return '' }
    if (/^h[1-6]$/.test(tag)) { const t = inline(el.children).replace(/\\\n/g, ' ').trim(); return t ? '#'.repeat(Number(tag[1])) + ' ' + t : '' }
    switch (tag) {
      case 'p': return blocks(el.children)
      case 'ul': case 'ol': return list(el)
      case 'hr': return '---'
      case 'img': return imageMd(attrOf(el, 'alt'), attrOf(el, 'src'))
      case 'iframe': return embed(el)
      case 'table': return gfmTable(el)
      case 'pre': return fence(textOf((el.children.find(c => isEl(c, 'code')) as Element | undefined) ?? el))
      case 'blockquote': {
        const cite = el.children.filter(c => isEl(c, 'cite')) as Element[]
        let body = blocks(el.children.filter(c => !isEl(c, 'cite')))
        for (const c of cite) { const t = inline(c.children).trim(); if (t) body += (body ? '\n\n' : '') + '—— ' + t }
        return body.split('\n').map(l => l ? '> ' + l : '>').join('\n')
      }
      case 'figure': {
        const caption = el.children.find(c => isEl(c, 'figcaption')) as Element | undefined
        const captionText = caption ? textOf(caption).trim() : ''
        const rest = el.children.filter(c => c !== caption)
        const img = rest.filter(c => isEl(c)).length === 1 ? findImg(rest) : undefined
        if (img) return imageMd(captionText || attrOf(img, 'alt'), attrOf(img, 'src'))
        const body = blocks(rest)
        return captionText ? body + '\n\n' + escapeText(captionText) : body
      }
      case 'details': {
        const summary = el.children.find(c => isEl(c, 'summary')) as Element | undefined
        return container('toggle', blocks(el.children.filter(c => c !== summary)), { label: summary ? inline(summary.children).trim() : '' })
      }
      default:
        count(report.unwrapped, tag + (classes(el)[0] ? '.' + classes(el)[0] : ''))
        return blocks(el.children)
    }
  }

  const convertBody = (raw: string): string => {
    let html = raw.replace(DYNAMIC_BLOCK, (_m, name) => { count(report.dropped, `wp:${name}`); return '' })
    if (!/<!--\s*wp:/.test(html)) html = autop(html)
    const notes: string[] = []
    html = html.replace(/\[ref\]([\s\S]*?)\[\/ref\]/g, (_m, note: string) => { notes.push(note); return `<myo-fn data-n="${notes.length}"></myo-fn>` })
    for (const m of html.matchAll(/\[([A-Za-z][\w-]*)(?:\s[^\]]*)?\]/g)) count(report.shortcodes, m[1])
    let md = blocks(fromHtml(html, { fragment: true }).children as ElementContent[])
    if (notes.length) md += '\n\n' + notes.map((note, i) =>
      `[^${i + 1}]: ${inline(fromHtml(note, { fragment: true }).children as ElementContent[]).trim().replace(/\n/g, '\n    ')}`).join('\n')
    return md.replace(/\n{3,}/g, '\n\n').trim()
  }

  // ---------- pages ----------
  const posts = imported.filter(p => p.type === 'post')
  const wpPages = imported.filter(p => p.type === 'page')
  const schema: PropertyDef[] = [
    { id: P.date, name: '发布日期', type: 'date' },
    { id: P.status, name: '状态', type: 'select', options: uniq(posts.map(p => STATUS[p.status])).map(n => opt(P.status, n)) },
    { id: P.categories, name: '分类', type: 'multi_select', options: uniq(posts.flatMap(categoriesOf)).map(n => opt(P.categories, n)) },
    { id: P.tags, name: '标签', type: 'multi_select', options: uniq(posts.flatMap(tagsOf)).map(n => opt(P.tags, n)) },
    { id: P.author, name: '作者', type: 'select', options: uniq(posts.map(authorOf).filter(Boolean)).map(n => opt(P.author, n)) },
    { id: P.url, name: '原链接', type: 'url' },
  ]
  const view: ViewDef = {
    id: derivedSid(`${siteKey}/posts/view`), name: '全部文章', type: 'table', filters: [],
    sorts: [{ property: P.date, direction: 'desc' }], columns: [P.date, P.categories, P.tags, P.author, P.status],
  }
  const commonProps = (p: WxrPost): Props => {
    const props: Props = {}
    const excerpt = p.excerpt.trim()
    if (excerpt) props[SYS.description] = excerpt.replace(/\s+/g, ' ')
    const thumb = p.meta.get('_thumbnail_id')
    const file = thumb && byId.get(thumb)?.meta.get('_wp_attached_file')
    if (file) {
      const ref = uploadRef(file)
      if (ref) props[SYS.cover] = ref
      else report.missingFiles.push(file)
    }
    return props
  }

  const out: BundlePage[] = []
  const base = Date.now() - 10_000_000
  out.push({ id: rootId, parentId: null, kind: 'page', title: site.name || '未命名站点', main: '', props: site.description ? { [SYS.description]: site.description } : {} })
  out.push({ id: collectionId, parentId: rootId, kind: 'collection', title: '文章', main: '', schema: { properties: schema }, views: [view], sortKey: ulid(base) })

  const byDate = (a: WxrPost, b: WxrPost) => a.date < b.date ? -1 : a.date > b.date ? 1 : Number(a.id) - Number(b.id)
  posts.sort(byDate).forEach((p, i) => {
    // Date only: date properties are shown and edited as dates; a time would show as `…T21:27` and be cut on edit.
    const date: DateValue = { start: p.date.slice(0, 10) }
    out.push({
      id: pageId(p.id), parentId: collectionId, kind: 'page', title: p.title, main: convertBody(p.content), sortKey: ulid(base + i),
      props: {
        ...commonProps(p),
        [P.date]: date,
        [P.status]: opt(P.status, STATUS[p.status]).id,
        [P.categories]: categoriesOf(p).map(c => opt(P.categories, c).id),
        [P.tags]: tagsOf(p).map(t => opt(P.tags, t).id),
        // Posts made by importers or generators may have no author: no value then, not an empty option.
        [P.author]: authorOf(p) ? opt(P.author, authorOf(p)).id : null,
        [P.url]: decode(p.link),
      },
    })
  })
  // Pages keep their tree; ones whose parent is not imported go under the root. Siblings by menu_order, then date.
  const parentOf = (p: WxrPost) => importedIds.has(p.parent) && byId.get(p.parent)?.type === 'page' ? pageId(p.parent) : rootId
  const visit = (parent: string) => {
    wpPages.filter(p => parentOf(p) === parent).sort((a, b) => a.menuOrder - b.menuOrder || byDate(a, b)).forEach((p, i) => {
      out.push({ id: pageId(p.id), parentId: parent, kind: 'page', title: p.title, main: convertBody(p.content), props: commonProps(p), sortKey: ulid(base + 1 + i) })
      visit(pageId(p.id))
    })
  }
  visit(rootId)

  report.posts = posts.length
  report.pages = wpPages.length
  report.files = files.size
  // The same image or link is often used more than once; list each once.
  report.missingFiles = [...new Set(report.missingFiles)]
  report.unresolvedLinks = [...new Set(report.unresolvedLinks)]
  return { pages: out, files: [...files.values()], report }
}
