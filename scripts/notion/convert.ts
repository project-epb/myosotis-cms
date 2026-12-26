// Usage: bunx tsx scripts/notion/convert.ts <cacheDir> <out.json> [--slug-db=<notion page id>]
//
// Stage 2 of the Notion migration: turn the recordMaps cached by crawl.ts into an import bundle.
// Runs offline and is deterministic, so it can be rerun until the output looks right.
//
// - Page ids are derived from Notion ids (same 128 bits, ULID alphabet): references resolve no matter
//   which page is converted first, and later partial imports link up by themselves.
// - Pages outside the crawl (private or out of scope) become external notion.so links.
// - Anything without a Myosotis equivalent is kept as a `::notion{type=…}` placeholder, never dropped.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ulid } from 'ulid'
import { UPLOAD } from '../../src/shared/file-ref'

type Json = any
const [cacheDir, outPath] = process.argv.slice(2).filter(a => !a.startsWith('--'))
// The Notion database epb-universe used for slug ↔ page mappings; folded into each page's sys.slugs.
const slugDbArg = process.argv.find(a => a.startsWith('--slug-db='))?.slice('--slug-db='.length)
if (!cacheDir || !outPath) { console.error('usage: convert.ts <cacheDir> <out.json>'); process.exit(1) }

const unwrap = (w: Json) => w?.value?.value ?? w?.value
const hex = (id: string) => id.replace(/-/g, '').toLowerCase()
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
/** Notion UUID → 26-char Crockford base32: the same 128 bits, so it is reversible and stable. */
function sid(notionId: string): string {
  let n = BigInt('0x' + hex(notionId))
  let out = ''
  for (let i = 0; i < 26; i++) { out = CROCKFORD[Number(n & 31n)] + out; n >>= 5n }
  return out
}
const short = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 12)
const notionUrl = (id: string) => `https://www.notion.so/${hex(id)}`

// ---------- load cache ----------
const crawl = JSON.parse(readFileSync(join(cacheDir, 'crawl.json'), 'utf8'))
const block = new Map<string, Json>()
const collection = new Map<string, Json>()
const view = new Map<string, Json>()
const users = new Map<string, Json>()
const queries = new Map<string, Json>() // collectionId -> { viewId -> result }
const queryPages = new Map<string, string[]>() // collectionId -> crawled pages whose recordMap shows its rows
for (const f of readdirSync(join(cacheDir, 'pages'))) {
  const rm = JSON.parse(readFileSync(join(cacheDir, 'pages', f), 'utf8'))
  for (const [id, w] of Object.entries<Json>(rm.block ?? {})) { const b = unwrap(w); if (b?.type && (!block.has(id) || b.content)) block.set(id, b) }
  for (const [id, w] of Object.entries<Json>(rm.collection ?? {})) { const c = unwrap(w); if (c?.schema) collection.set(id, c) }
  for (const [id, w] of Object.entries<Json>(rm.collection_view ?? {})) { const v = unwrap(w); if (v?.type) view.set(id, v) }
  for (const [id, w] of Object.entries<Json>(rm.notion_user ?? {})) { const x = unwrap(w); if (x) users.set(id, x) }
  for (const [cid, vs] of Object.entries<Json>(rm.collection_query ?? {})) {
    queries.set(cid, { ...queries.get(cid), ...vs })
    queryPages.set(cid, [...(queryPages.get(cid) ?? []), f.replace(/\.json$/, '')])
  }
}
const crawled = new Set<string>(crawl.pages)
const dash = (id: string) => { const h = hex(id); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` }
const emoji: Record<string, { name: string }> = existsSync(join(cacheDir, 'emoji.json')) ? JSON.parse(readFileSync(join(cacheDir, 'emoji.json'), 'utf8')) : {}
const external: Record<string, { title: string | null }> = crawl.external ?? {}

const report = { placeholders: {} as Record<string, number>, droppedProps: [] as string[], externalLinks: 0, missingFiles: [] as string[], unsupportedFilters: 0 }
const bump = (k: string) => { report.placeholders[k] = (report.placeholders[k] ?? 0) + 1 }

// ---------- files ----------
const files: { key: string, path: string, name: string, mime: string }[] = []
const fileKeys = new Map<string, string>()
/** Placeholder `fk_…` for a downloaded attachment, or null when crawl.ts could not fetch it. */
function fileRef(cacheKey: string): string | null {
  if (fileKeys.has(cacheKey)) return fileKeys.get(cacheKey)!
  const path = join(cacheDir, 'files', cacheKey)
  if (!existsSync(path + '.json')) return null
  const meta = JSON.parse(readFileSync(path + '.json', 'utf8'))
  const key = 'fk_' + short(cacheKey)
  files.push({ key, path, name: meta.name, mime: meta.mime })
  fileKeys.set(cacheKey, key)
  return key
}

// ---------- pages, collections ----------
const isPage = (b: Json) => b && (b.type === 'page' || b.type === 'collection_view_page')
/**
 * Collection a database block shows. A linked view that was copied from elsewhere carries neither
 * collection_pointer nor collection_id; only its view records point at the collection.
 */
const collectionOf = (b: Json): string | null =>
  b?.format?.collection_pointer?.id ?? b?.collection_id
  ?? (b?.view_ids ?? []).map((v: string) => view.get(v)?.format?.collection_pointer?.id).find(Boolean) ?? null
/** Nearest enclosing page-like block (page, full-page database, or inline database block). */
function hostOf(b: Json): Json | null {
  let cur = b
  for (let guard = 0; cur && guard < 200; guard++) {
    if (cur.parent_table === 'collection') return { kind: 'collection', id: cur.parent_id }
    if (cur.parent_table !== 'block') return null
    const p = block.get(cur.parent_id)
    if (!p) return null
    if (isPage(p)) return { kind: 'block', id: p.id }
    cur = p
  }
  return null
}
/**
 * Where each Notion collection lives in Myosotis: the full-page database itself, the page holding an inline
 * database, or — when the original host is private but rows are reachable through a linked view on a
 * public page — adopted under the first such page. The id stays derived from the original host.
 */
const colPlace = new Map<string, { id: string, parent: string | null, create: 'page' | 'inline' | 'adopted', host: string }>()
function placeCollections() {
  for (const [cid, c] of collection) {
    const host = block.get(c.parent_id)
    if (host?.type === 'collection_view_page' && crawled.has(host.id)) { colPlace.set(cid, { id: sid(host.id), parent: null, create: 'page', host: host.id }); continue }
    if (host?.type === 'collection_view') {
      const h = hostOf(host)
      if (h?.kind === 'block' && crawled.has(h.id)) { colPlace.set(cid, { id: sid(host.id), parent: sid(h.id), create: 'inline', host: host.id }); continue }
    }
    for (const b of block.values()) {
      if (b.type !== 'collection_view' || collectionOf(b) !== cid) continue
      const h = hostOf(b)
      if (h?.kind === 'block' && crawled.has(h.id)) { colPlace.set(cid, { id: sid(c.parent_id), parent: sid(h.id), create: 'adopted', host: b.id }); break }
    }
    // The view block may hang off content the recordMap does not include; fall back to the page that
    // carried the collection's rows.
    const shownOn = (queryPages.get(cid) ?? []).filter(p => crawled.has(p)).sort()[0]
    if (!colPlace.has(cid) && shownOn) colPlace.set(cid, { id: sid(c.parent_id), parent: sid(shownOn), create: 'adopted', host: c.parent_id })
    // Rows reachable only through pages that are not imported: keep the collection under the workspace root.
    if (!colPlace.has(cid) && (queryPages.get(cid) ?? []).length && [...block.values()].some(b => b.parent_table === 'collection' && b.parent_id === cid && crawled.has(b.id))) {
      colPlace.set(cid, { id: sid(c.parent_id), parent: sid(crawl.roots[0]), create: 'adopted', host: c.parent_id })
    }
  }
}
const collectionPage = (cid: string) => colPlace.get(cid)?.id ?? null
const pageTitle = (b: Json) => (b?.properties?.title ?? []).map((s: Json) => s[0]).join('')
function linkTarget(notionId: string): { internal: string } | { external: string, title: string } {
  const b = block.get(notionId)
  if (crawled.has(notionId) || (b && b.type === 'collection_view_page' && crawled.has(b.id))) return { internal: sid(notionId) }
  report.externalLinks++
  return { external: notionUrl(notionId), title: external[notionId]?.title ?? pageTitle(b) ?? '' }
}

// ---------- rich text ----------
const PUNCT = /[\p{P}\p{S}\s]/u
function escapeText(s: string) {
  return s.replace(/[\\`*_[\]<>~|$]/g, m => '\\' + m).replace(/^([#>+-]|\d+[.)])(?=\s)/gm, m => '\\' + m).replace(/:(?=[A-Za-z])/g, '\\:')
}
function wrap(text: string, md: string, html: string) {
  // CommonMark flanking rules break `**…**` next to CJK punctuation or inner edge spaces; use HTML then.
  const lead = /^\s*/.exec(text)![0], trail = /\s*$/.exec(text)![0]
  const core = text.slice(lead.length, text.length - trail.length)
  if (!core) return text
  const unsafe = PUNCT.test(core[0]) || PUNCT.test(core.at(-1)!)
  return lead + (unsafe ? `<${html}>${core}</${html}>` : `${md}${core}${md}`) + trail
}
const COLOR = /^(gray|brown|orange|yellow|teal|green|blue|purple|pink|red)(_background)?$/
function rich(segs: Json[] | undefined): string {
  if (!segs) return ''
  let out = ''
  for (const seg of segs) {
    const raw: string = seg[0] ?? ''
    const decos: Json[] = seg[1] ?? []
    const has = (k: string) => decos.find(d => d[0] === k)
    const p = has('p')
    if (p) {
      const t = linkTarget(p[1])
      out += 'internal' in t ? `:page{#${t.internal}}` : `[${escapeText(t.title || 'Notion 页面')}](${t.external})`
      continue
    }
    const u = has('u'); if (u) { const usr = users.get(u[1]); out += escapeText('@' + (usr?.name ?? [usr?.given_name, usr?.family_name].filter(Boolean).join(' ') ?? '用户')); continue }
    const d = has('d'); if (d) { const v = d[1] ?? {}; out += escapeText([v.start_date, v.start_time].filter(Boolean).join(' ') + (v.end_date ? ' → ' + [v.end_date, v.end_time].filter(Boolean).join(' ') : '')); continue }
    const e = has('e'); if (e) { out += `$${e[1]}$`; continue }
    const ce = has('ce')
    if (ce) {
      const key = emoji[ce[1]] ? fileRef(`emoji.${ce[1]}`) : null
      out += key ? `:emoji[${escapeText(emoji[ce[1]].name)}]{src="${UPLOAD}${key}"}` : `:notion[‣]{type="custom_emoji" id=${attr(ce[1])}}`
      continue
    }
    let text = has('c') ? '`' + raw.replace(/`/g, 'ˋ') + '`' : escapeText(raw).replace(/\n/g, '\\\n')
    if (!has('c')) {
      if (has('b')) text = wrap(text, '**', 'strong')
      if (has('i')) text = wrap(text, '*', 'em')
      if (has('s')) text = wrap(text, '~~', 'del')
    }
    if (has('_')) text = `<u>${text}</u>`
    const classes = decos.filter(x => x[0] === 'h' && COLOR.test(x[1])).map(x => x[1].endsWith('_background') ? `bg-${x[1].replace('_background', '')}` : `c-${x[1]}`)
    if (classes.length) text = `:span[${text}]{${classes.map(c => '.' + c).join(' ')}}`
    const a = has('a')
    if (a) {
      const m = /notion\.(?:so|site|com)\/(?:[^?#]*?)([0-9a-f]{32})(?:[?#]|$)/.exec(a[1])
      const t = m ? linkTarget(m[1].replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5')) : null
      text = t && 'internal' in t ? `:page[${text}]{#${t.internal}}` : `[${text}](${a[1].replace(/[()\s]/g, encodeURIComponent)})`
    }
    out += text
  }
  return out
}
const plain = (segs: Json[] | undefined) => (segs ?? []).map(s => s[0]).join('')
/** Page/callout icon: emoji text, a downloaded custom emoji or upload (`upload:…`), or a public URL. */
function iconValue(icon: string, uploadKey: string): string | undefined {
  const ce = /^notion:\/\/custom_emoji\/[0-9a-f-]+\/([0-9a-f-]+)$/.exec(icon)
  if (ce) { const k = emoji[ce[1]] ? fileRef(`emoji.${ce[1]}`) : null; return k ? `${UPLOAD}${k}` : undefined }
  if (/attachment:|secure\.notion-static|prod-files-secure/.test(icon)) { const k = fileRef(uploadKey); return k ? `${UPLOAD}${k}` : undefined }
  return icon.startsWith('/') ? 'https://www.notion.so' + icon : icon
}
/** Plain text for text properties, keeping page mentions as `:page{#id}` tokens (or the title when outside). */
function textWithMentions(segs: Json[] | undefined): string {
  return (segs ?? []).map(seg => {
    const p = (seg[1] ?? []).find((d: Json) => d[0] === 'p')
    if (p) { const t = linkTarget(p[1]); return 'internal' in t ? `:page{#${t.internal}}` : (t.title || 'Notion 页面') }
    const ce = (seg[1] ?? []).find((d: Json) => d[0] === 'ce')
    if (ce) return emoji[ce[1]] ? `:${emoji[ce[1]].name}:` : ''
    return seg[0] ?? ''
  }).join('')
}
const attr = (v: string) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')}"`

// ---------- blocks ----------
function container(name: string, inner: string, opts: { label?: string, attrs?: Record<string, string | number | undefined> } = {}) {
  const depth = Math.max(0, ...[...inner.matchAll(/^\s*(:{3,})/gm)].map(m => m[1].length))
  const fence = ':'.repeat(Math.max(3, depth + 1))
  const attrs = Object.entries(opts.attrs ?? {}).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${attr(String(v))}`).join(' ')
  return `${fence}${name}${opts.label !== undefined ? `[${opts.label}]` : ''}${attrs ? `{${attrs}}` : ''}\n${inner}\n${fence}`
}
const indent = (s: string, pad: string) => s.split('\n').map(l => l ? pad + l : l).join('\n')
const LIST = new Set(['bulleted_list', 'numbered_list', 'to_do'])
const LANG: Record<string, string> = { 'plain text': '', 'c++': 'cpp', 'c#': 'csharp', shell: 'bash' }

interface Ctx { pageId: string, linkedViews: { collection: string, views: string[] }[] }

function file(b: Json, kind: 'image' | 'video' | 'audio' | 'file' | 'pdf' | 'embed'): string {
  const src: string = b.properties?.source?.[0]?.[0] ?? ''
  const caption = rich(b.properties?.caption)
  const name = plain(b.properties?.title) || src.split('/').pop()?.split('?')[0] || 'file'
  let url = src
  if (/attachment:|secure\.notion-static|prod-files-secure/.test(src)) {
    const key = fileRef(b.id)
    if (key) url = `${UPLOAD}${key}`
    else { report.missingFiles.push(b.id); return `::notion{type=${attr(kind)} id=${attr(b.id)} src=${attr(src)}}` }
  }
  if (kind === 'image') return `![${caption}](${url})`
  if (kind === 'video') return `::video{src=${attr(url)}${caption ? ` caption=${attr(plain(b.properties?.caption))}` : ''}}`
  if (kind === 'embed' && !url.startsWith(UPLOAD)) return `::embed{src=${attr(url)}}`
  return `[${caption || escapeText(name)}](${url})`
}

function blocks(ids: string[] | undefined, ctx: Ctx): string {
  let out = ''
  let n = 0
  let prevType = ''
  for (const id of ids ?? []) {
    const b = block.get(id)
    if (!b || b.alive === false) continue
    n = b.type === 'numbered_list' ? n + 1 : 0
    const md = one(b, ctx, n)
    if (md === null) continue
    // Consecutive items of one list stay tight; anything else is a new paragraph.
    const sameList = LIST.has(b.type) && b.type === prevType
    out += (out ? (sameList ? '\n' : '\n\n') : '') + md
    prevType = b.type
  }
  return out
}

function one(b: Json, ctx: Ctx, listIndex: number): string | null {
  const title = rich(b.properties?.title)
  const kids = () => blocks(b.content, ctx)
  switch (b.type) {
    case 'text': { const k = kids(); return (title || '') + (k ? '\n\n' + k : '') || null }
    case 'header': case 'sub_header': case 'sub_sub_header': case 'header_4': {
      const level = { header: 1, sub_header: 2, sub_sub_header: 3, header_4: 4 }[b.type as string]!
      if (b.format?.toggleable) return container('toggle', kids(), { label: title, attrs: { heading: level } })
      return `${'#'.repeat(level)} ${title}`
    }
    case 'bulleted_list': { const k = kids(); return `- ${title}` + (k ? '\n' + indent(k, '  ') : '') }
    case 'numbered_list': { const k = kids(); return `${listIndex}. ${title}` + (k ? '\n' + indent(k, '   ') : '') }
    case 'to_do': { const k = kids(); return `- [${b.properties?.checked?.[0]?.[0] === 'Yes' ? 'x' : ' '}] ${title}` + (k ? '\n' + indent(k, '  ') : '') }
    case 'toggle': return container('toggle', kids(), { label: title })
    case 'quote': { const body = [title, kids()].filter(Boolean).join('\n\n'); return body.split('\n').map(l => '> ' + l).join('\n') }
    case 'callout': return container('callout', [title, kids()].filter(Boolean).join('\n\n'), { attrs: { icon: b.format?.page_icon ? iconValue(b.format.page_icon, `${b.id}.icon`) : undefined, color: b.format?.block_color } })
    case 'divider': return '---'
    case 'image': return file(b, 'image')
    case 'video': return file(b, 'video')
    case 'audio': return file(b, 'audio')
    case 'file': return file(b, 'file')
    case 'pdf': return file(b, 'pdf')
    case 'embed': return file(b, 'embed')
    case 'bookmark': {
      const f = b.format ?? {}
      return `::bookmark{url=${attr(plain(b.properties?.link))}${b.properties?.title ? ` title=${attr(plain(b.properties.title))}` : ''}${b.properties?.description ? ` description=${attr(plain(b.properties.description))}` : ''}${f.bookmark_icon ? ` icon=${attr(f.bookmark_icon)}` : ''}${f.bookmark_cover ? ` cover=${attr(f.bookmark_cover)}` : ''}${b.properties?.caption ? ` caption=${attr(plain(b.properties.caption))}` : ''}}`
    }
    case 'code': {
      const code = plain(b.properties?.title)
      const ticks = '`'.repeat(Math.max(3, ...[...code.matchAll(/`+/g)].map(m => m[0].length + 1)))
      const lang = plain(b.properties?.language).toLowerCase()
      const caption = plain(b.properties?.caption)
      return `${ticks}${LANG[lang] ?? lang.replace(/\s+/g, '')}${caption ? ` title=${attr(caption)}` : ''}\n${code}\n${ticks}`
    }
    // A fenced block keeps TeX verbatim; `$$` blocks get mangled by setext headings when a line is just `=`.
    case 'equation': return '```math\n' + plain(b.properties?.title) + '\n```'
    case 'table': {
      const order: string[] = b.format?.table_block_column_order ?? []
      const rows = (b.content ?? []).map((rid: string) => block.get(rid)).filter(Boolean)
      if (!rows.length || !order.length) return null
      const cells = rows.map((r: Json) => order.map(c => rich(r.properties?.[c]).replace(/\|/g, '\\|').replace(/\\\n/g, '<br>').replace(/\n/g, '<br>')))
      const head = b.format?.table_block_column_header ? cells[0] : order.map(() => '')
      const body = b.format?.table_block_column_header ? cells.slice(1) : cells
      const table = [`| ${head.join(' | ')} |`, `|${' --- |'.repeat(order.length)}`, ...body.map((r: string[]) => `| ${r.join(' | ')} |`)].join('\n')
      return b.format?.table_block_row_header ? container('table', table, { attrs: { 'row-header': 'true' } }) : table
    }
    case 'column_list': {
      const cols = (b.content ?? []).map((cid: string) => block.get(cid)).filter(Boolean)
      return container('columns', cols.map((c: Json) => container('column', blocks(c.content, ctx), { attrs: { ratio: c.format?.column_ratio === undefined ? undefined : Math.round(c.format.column_ratio * 1e4) / 1e4 } })).join('\n\n'))
    }
    case 'column': return blocks(b.content, ctx)
    case 'tab': {
      const tabs = (b.content ?? []).map((tid: string) => block.get(tid)).filter(Boolean)
      return container('tabs', tabs.map((t: Json) => container('tab', blocks(t.content, ctx), { label: rich(t.properties?.title) })).join('\n\n'))
    }
    case 'page': case 'collection_view_page': {
      const t = linkTarget(b.id)
      return 'internal' in t ? `:page{#${t.internal}}` : `[${escapeText(t.title || pageTitle(b) || 'Notion 页面')}](${t.external})`
    }
    case 'alias': {
      const target = b.format?.alias_pointer?.id
      if (!target) return null
      const t = linkTarget(target)
      return 'internal' in t ? `:page{#${t.internal}}` : `[${escapeText(t.title || 'Notion 页面')}](${t.external})`
    }
    case 'collection_view': {
      const cid = collectionOf(b)
      const place = cid && colPlace.get(cid)
      if (!place) {
        bump('linked database outside crawl')
        return `::notion{type="collection_view" id=${attr(b.id)}}`
      }
      const viewIds: string[] = (b.view_ids ?? []).filter((v: string) => view.has(v))
      if (place.host !== b.id) ctx.linkedViews.push({ collection: cid, views: viewIds })
      return viewIds.length ? `::view{#${sid(viewIds[0])}}` : null
    }
    case 'transclusion_container': return blocks(b.content, ctx)
    case 'transclusion_reference': {
      const src = block.get(b.format?.transclusion_reference_pointer?.id)
      if (src) return blocks(src.content, ctx)
      bump('synced block source not crawled')
      return `::notion{type="transclusion_reference" id=${attr(b.id)}}`
    }
    case 'table_of_contents': return '::toc'
    case 'breadcrumb': return null
    default:
      bump(b.type)
      return `::notion{type=${attr(b.type)} id=${attr(b.id)}}`
  }
}

// ---------- schema, props, views ----------
const pid = (cid: string, propId: string) => 'p_' + short(cid + '/' + propId)
const optColor = (c: string | undefined) => c === 'teal' ? 'green' : c && ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'].includes(c) ? c : 'gray'
const optId = (o: Json) => 'o_' + short(o.id ?? o.value)

interface PropDef { id: string, name: string, type: string, options?: { id: string, name: string, color: string }[], target?: string, multiple?: boolean }
const schemas = new Map<string, { defs: PropDef[], byNotion: Map<string, PropDef> }>()

function schemaOf(cid: string) {
  if (schemas.has(cid)) return schemas.get(cid)!
  const c = collection.get(cid)
  const defs: PropDef[] = []
  const byNotion = new Map<string, PropDef>()
  const skipDual = new Set<string>()
  const entries = Object.entries<Json>(c.schema)
  // Dual relations: keep one side; the other is derivable as "referenced by". Prefer the single-valued side.
  for (const [id, p] of entries) {
    if (p.type !== 'relation' || !p.property || skipDual.has(id)) continue
    const other = c.schema[p.property]
    if (p.collection_id === cid && other) {
      const keepThis = p.limit === 1 || (other.limit !== 1 && id < p.property)
      skipDual.add(keepThis ? p.property : id)
    } else if (p.collection_id !== cid) {
      // Cross-collection dual: the other side lives in the target collection; keep the side owned here
      // only if its id sorts first, so exactly one of the pair survives.
      const back = collection.get(p.collection_id)?.schema?.[p.property]
      if (back && cid > p.collection_id) skipDual.add(id)
    }
  }
  for (const [id, p] of entries) {
    if (p.type === 'title') continue
    const name = p.name ?? id
    const base = { id: pid(cid, id), name }
    let def: PropDef | null = null
    switch (p.type) {
      case 'text': case 'email': case 'phone_number': case 'person': case 'created_by': case 'last_edited_by': def = { ...base, type: 'text' }; break
      case 'number': def = { ...base, type: 'number' }; break
      case 'checkbox': def = { ...base, type: 'checkbox' }; break
      case 'url': def = { ...base, type: 'url' }; break
      case 'date': case 'created_time': case 'last_edited_time': def = { ...base, type: 'date' }; break
      case 'select': case 'status': def = { ...base, type: 'select', options: (p.options ?? []).map((o: Json) => ({ id: optId(o), name: o.value, color: optColor(o.color) })) }; break
      case 'multi_select': def = { ...base, type: 'multi_select', options: (p.options ?? []).map((o: Json) => ({ id: optId(o), name: o.value, color: optColor(o.color) })) }; break
      case 'file': def = { ...base, type: 'files' }; break
      case 'relation': {
        if (skipDual.has(id)) break
        const target = collectionPage(p.collection_id)
        if (target) def = { ...base, type: 'relation', target, multiple: p.limit !== 1 }
        else report.droppedProps.push(`${plain(c.name)}.${name} (relation to a database outside the crawl)`)
        break
      }
      default: report.droppedProps.push(`${plain(c.name)}.${name} (${p.type})`)
    }
    if (def) { defs.push(def); byNotion.set(id, def) }
  }
  const s = { defs, byNotion }
  schemas.set(cid, s)
  return s
}

function props(row: Json, cid: string): Record<string, unknown> {
  const { byNotion } = schemaOf(cid)
  const c = collection.get(cid)
  const out: Record<string, unknown> = {}
  for (const [nid, def] of byNotion) {
    const p = c.schema[nid]
    const v = row.properties?.[nid]
    const isoDay = (ms: number) => new Date(ms).toISOString()
    switch (p.type) {
      case 'created_time': out[def.id] = { start: isoDay(row.created_time) }; continue
      case 'last_edited_time': out[def.id] = { start: isoDay(row.last_edited_time) }; continue
      case 'created_by': case 'last_edited_by': {
        const u = users.get(p.type === 'created_by' ? row.created_by_id : row.last_edited_by_id)
        if (u?.name) out[def.id] = u.name
        continue
      }
    }
    if (!v) continue
    switch (def.type) {
      case 'text': {
        const txt = p.type === 'person'
          ? v.flatMap((s: Json) => (s[1] ?? []).filter((d: Json) => d[0] === 'u').map((d: Json) => users.get(d[1])?.name ?? '')).filter(Boolean).join('、')
          : textWithMentions(v)
        if (txt) out[def.id] = txt
        break
      }
      case 'number': { const n = Number(plain(v)); if (plain(v) !== '' && !Number.isNaN(n)) out[def.id] = n; break }
      case 'checkbox': out[def.id] = plain(v) === 'Yes'; break
      case 'url': if (plain(v)) out[def.id] = plain(v); break
      case 'date': {
        const d = v.flatMap((s: Json) => s[1] ?? []).find((x: Json) => x[0] === 'd')?.[1]
        if (d?.start_date) out[def.id] = { start: d.start_date + (d.start_time ? `T${d.start_time}` : ''), ...(d.end_date ? { end: d.end_date + (d.end_time ? `T${d.end_time}` : '') } : {}) }
        break
      }
      case 'select': { const name = plain(v).split(',')[0]; const o = def.options!.find(x => x.name === name); if (o) out[def.id] = o.id; break }
      case 'multi_select': { const names = plain(v).split(','); const ids = def.options!.filter(o => names.includes(o.name)).map(o => o.id); if (ids.length) out[def.id] = ids; break }
      case 'relation': {
        const ids = v.flatMap((s: Json) => (s[1] ?? []).filter((d: Json) => d[0] === 'p').map((d: Json) => d[1])).filter((x: string) => crawled.has(x)).map(sid)
        if (ids.length) out[def.id] = ids
        break
      }
      case 'files': {
        const keys: string[] = []
        v.forEach((s: Json, i: number) => {
          const a = (s[1] ?? []).find((d: Json) => d[0] === 'a')?.[1]
          if (!a) return
          const k = fileRef(`${row.id}.${encodeURIComponent(nid)}.${i}`)
          if (k) keys.push(k)
          else report.missingFiles.push(`${row.id} ${nid}`)
        })
        if (keys.length) out[def.id] = keys
        break
      }
    }
  }
  return out
}

function views(cid: string, viewIds: string[]) {
  const { defs, byNotion } = schemaOf(cid)
  const mapProp = (nid: string) => nid === 'title' ? 'sys.title' : byNotion.get(nid)?.id
  return viewIds.map(vid => view.get(vid)).filter(Boolean).map((v: Json) => {
    const f = v.format ?? {}
    const visible: string[] = (f.table_properties ?? f.gallery_properties ?? f.list_properties ?? [])
      .filter((x: Json) => x.visible !== false).map((x: Json) => mapProp(x.property)).filter((x: string | undefined) => x && x !== 'sys.title')
    const sorts = ((v.query2 ?? v.query)?.sort ?? []).map((s: Json) => ({ property: mapProp(s.property), direction: s.direction === 'descending' ? 'desc' : 'asc' })).filter((s: Json) => s.property)
    if ((v.query2?.filter?.filters ?? []).length) report.unsupportedFilters++
    const cover = v.type === 'gallery'
      ? f.gallery_cover?.type === 'property' ? mapProp(f.gallery_cover.property) : f.gallery_cover?.type === 'page_cover' ? 'sys.cover' : 'sys.body_image'
      : undefined
    return {
      id: sid(v.id), name: v.name || (v.type === 'gallery' ? '画廊' : '表格'), type: v.type === 'gallery' ? 'gallery' : 'table',
      filters: [], sorts, columns: visible.length ? visible : defs.slice(0, 8).map(d => d.id), ...(cover ? { cover } : {}),
    }
  })
}

// ---------- slug database → sys.slugs ----------
// Rows map a slug to a page; the first row per page is canonical, later ones are aliases (universe's rule).
// The database and its rows are not imported; links to them fall back to notion.so.
const slugsByPage = new Map<string, string[]>()
const descByPage = new Map<string, string>()
const slugReport = { slugs: 0, invalid: [] as string[], duplicate: [] as string[] }
if (slugDbArg) {
  const dbBlock = dash(slugDbArg)
  const cid = [...collection.entries()].find(([, c]) => c.parent_id === dbBlock)?.[0]
  if (!cid) throw new Error(`slug database ${slugDbArg} is not in the crawl cache`)
  const schema = collection.get(cid).schema
  const pageKey = Object.keys(schema).find(k => schema[k].name === '页面')
  const descKey = Object.keys(schema).find(k => schema[k].name === '描述')
  const res = Object.values<Json>(queries.get(cid) ?? {})[0]
  const rowIds: string[] = res?.collection_group_results?.blockIds ?? res?.blockIds ?? []
  const owner = new Map<string, string>()
  for (const rid of rowIds) {
    const row = block.get(rid)
    const slug = plain(row?.properties?.title).normalize('NFC').trim()
    const target = (row?.properties?.[pageKey ?? ''] ?? []).flatMap((seg: Json) => seg[1] ?? []).find((d: Json) => d[0] === 'p')?.[1]
    if (!slug || !target) continue
    if (/[/\\#?%]/.test(slug)) { slugReport.invalid.push(slug); continue }
    if (owner.has(slug)) { if (owner.get(slug) !== target) slugReport.duplicate.push(slug); continue }
    owner.set(slug, target)
    slugsByPage.set(sid(target), [...(slugsByPage.get(sid(target)) ?? []), slug])
    // Only the canonical (first) row's description is the page's; alias rows carry notes like "#重定向".
    const desc = descKey ? plain(row.properties[descKey]).trim() : ''
    if (desc && slugsByPage.get(sid(target))!.length === 1) descByPage.set(sid(target), desc)
    slugReport.slugs++
  }
  crawled.delete(dbBlock)
  for (const rid of rowIds) crawled.delete(rid)
  collection.delete(cid)
}

// ---------- assemble ----------
interface OutPage { id: string, parentId: string | null, kind: 'page' | 'collection', title: string, main: string, props?: Record<string, unknown>, schema?: Json, views?: Json[], createdAt?: number, sortKey?: string, notionId: string }
const out = new Map<string, OutPage>()
const linkedViewsByCollection = new Map<string, Set<string>>()

const iconProps = (b: Json) => {
  // Everything crawled was readable anonymously (published to the web in Notion): the root is public and
  // every other page inherits that.
  const p: Record<string, unknown> = b.id === crawl.roots[0] ? { 'sys.access': 'edit', 'sys.public': true } : {}
  const icon = b.format?.page_icon
  if (icon) {
    const v = iconValue(icon, `${b.id}.icon`)
    if (v) p['sys.icon'] = v
  }
  const cover = b.format?.page_cover
  if (cover) {
    const key = /attachment:|secure\.notion-static|prod-files-secure/.test(cover) ? fileRef(b.id) : null
    p['sys.cover'] = key ? `${UPLOAD}${key}` : cover.startsWith('/') ? 'https://www.notion.so' + cover : cover
    if (typeof b.format?.page_cover_position === 'number') p['sys.cover_position'] = b.format.page_cover_position
  }
  return p
}

function parentOf(b: Json): string | null {
  // Only the first root is the top of the tree; extra roots sit under their real Notion parent when it was crawled.
  if (b.id === crawl.roots[0]) return null
  const h = hostOf(b)
  if (!h) return null
  if (h.kind === 'collection') return collectionPage(h.id)
  return sid(h.id)
}

placeCollections()
for (const id of crawled) {
  const b = block.get(id)
  if (!b) continue
  const ctx: Ctx = { pageId: id, linkedViews: [] }
  if (b.type === 'collection_view_page') {
    const cid = collectionOf(b)
    if (!cid || !collection.has(cid)) continue
    const c = collection.get(cid)
    const { defs } = schemaOf(cid)
    out.set(sid(id), {
      id: sid(id), notionId: id, parentId: parentOf(b), kind: 'collection', title: plain(c.name) || pageTitle(b) || '未命名集合',
      main: rich(c.description), schema: { properties: defs }, views: views(cid, b.view_ids ?? []), createdAt: b.created_time, props: iconProps(b),
    })
  } else {
    const cid = b.parent_table === 'collection' ? b.parent_id : null
    const main = blocks(b.content, ctx)
    out.set(sid(id), {
      id: sid(id), notionId: id, parentId: parentOf(b), kind: 'page', title: pageTitle(b) || '未命名', main,
      props: { ...(cid && collection.has(cid) ? props(b, cid) : {}), ...iconProps(b) }, createdAt: b.created_time,
    })
  }
  for (const lv of ctx.linkedViews) {
    const set = linkedViewsByCollection.get(lv.collection) ?? new Set()
    lv.views.forEach(v => set.add(v))
    linkedViewsByCollection.set(lv.collection, set)
  }
}

// Inline and adopted databases become collection pages under the page that shows them.
for (const [cid, place] of colPlace) {
  if (place.create === 'page') continue
  const c = collection.get(cid)
  const host = block.get(place.host)
  const { defs } = schemaOf(cid)
  out.set(place.id, {
    id: place.id, notionId: place.create === 'inline' ? place.host : c.parent_id, parentId: place.parent, kind: 'collection', title: plain(c.name) || '未命名集合',
    main: rich(c.description), schema: { properties: defs }, views: views(cid, host?.view_ids ?? []), createdAt: host?.created_time,
  })
}
// Views defined on linked database blocks join the original collection, so their embeds resolve.
for (const [cid, viewIds] of linkedViewsByCollection) {
  const page = out.get(collectionPage(cid) ?? '')
  if (!page) continue
  const have = new Set(page.views!.map((v: Json) => v.id))
  page.views!.push(...views(cid, [...viewIds]).filter(v => !have.has(v.id)))
}

for (const [id, slugs] of slugsByPage) {
  const p = out.get(id)
  if (p) p.props = { ...(p.props ?? {}), 'sys.slugs': slugs, ...(descByPage.has(id) ? { 'sys.description': descByPage.get(id) } : {}) }
}

// Sort keys: children in Notion's order (page content order; collection rows in their first view's order).
const order = new Map<string, number>()
for (const p of out.values()) {
  const b = block.get(p.notionId)
  const kids: string[] = [...(b?.content ?? [])]
  const cid = b?.type === 'collection_view_page' || b?.type === 'collection_view' ? collectionOf(b) : null
  if (cid) {
    const res = Object.values<Json>(queries.get(cid) ?? {})[0]
    kids.push(...(res?.collection_group_results?.blockIds ?? res?.blockIds ?? []))
  }
  // Child pages can sit inside columns or toggles; walk the content tree in reading order.
  const seenKids: string[] = []
  const walk = (ids: string[]) => { for (const k of ids) { if (out.has(sid(k))) seenKids.push(k); const kb = block.get(k); if (kb && !isPage(kb) && kb.type !== 'collection_view') walk(kb.content ?? []); else if (kb?.type === 'collection_view' && out.has(sid(k))) { /* inline db */ } } }
  walk(kids)
  seenKids.forEach((k, i) => { if (!order.has(sid(k))) order.set(sid(k), i) })
}
const base = Date.now() - 10_000_000
const sorted: OutPage[] = []
const placed = new Set<string>()
const byParent = new Map<string | null, OutPage[]>()
for (const p of out.values()) {
  const parent = p.parentId && out.has(p.parentId) ? p.parentId : null
  if (p.parentId && !out.has(p.parentId)) p.parentId = null
  byParent.set(parent, [...(byParent.get(parent) ?? []), p])
}
const visit = (parent: string | null) => {
  const kids = (byParent.get(parent) ?? []).sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9) || (a.createdAt ?? 0) - (b.createdAt ?? 0))
  kids.forEach((k, i) => { k.sortKey = ulid(base + i); if (!placed.has(k.id)) { placed.add(k.id); sorted.push(k) } visit(k.id) })
}
visit(null)

writeFileSync(outPath, JSON.stringify({ pages: sorted.map(({ notionId, ...p }) => p), files }, null, 0))
const unreachable = Object.keys(crawl.unreachable ?? {})
console.log(JSON.stringify({ slugs: slugReport, pages: sorted.length, collections: sorted.filter(p => p.kind === 'collection').length, files: files.length, unreachable: unreachable.length, ...report }, null, 1))
