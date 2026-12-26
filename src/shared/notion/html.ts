// Notion "Export → HTML" (folder or zip, unpacked by ./zip) → import bundle. Pure and environment-free:
// the admin runs it in the browser, scripts/notion/convert-html.ts in Node; both feed the same import API.
//
// - Page ids are derived from Notion ids exactly as scripts/notion/convert.ts does, so pages from either
//   migration recognise each other and a second import updates the first one's pages.
// - The HTML carries one table per database (the exported view's visible columns), each row page's own
//   property table, and a CSV with every column but no row ids. A database's schema is pieced together
//   from all three; see the spec (docs/specs/2026-12-03-notion-html-import.md).
// - Anything without a Myosotis equivalent becomes a `::notion{…}` placeholder and is counted, never dropped.
import { fromHtml } from 'hast-util-from-html'
import type { Element, ElementContent, Root, RootContent } from 'hast'
import { ulid } from 'ulid'
import type { PropType, PropValue, Props, PropertyDef, SelectOption, ViewDef } from '../model'
import { UPLOAD } from '../file-ref'
import { normPath, type ExportFiles } from './zip'

export interface BundlePage {
  id: string
  /** null: a root of the export; the importer puts it under the chosen parent. */
  parentId: string | null
  kind: 'page' | 'collection'
  title: string
  main: string
  props?: Props
  schema?: { properties: PropertyDef[] }
  views?: ViewDef[]
  sortKey?: string
}
/** An export file to upload; bodies and props refer to it as `upload:<key>` until the importer swaps in its id. */
export interface BundleFile { key: string, path: string, name: string, mime: string }
export interface ConvertReport {
  pages: number
  collections: number
  files: number
  /** Blocks kept as `::notion` placeholders, by kind. */
  placeholders: Record<string, number>
  /** Database properties not imported, as `database.property (reason)`. */
  droppedProps: string[]
  /** Local paths the HTML points at that are not in the export. */
  missingFiles: string[]
  /** Links to Notion pages outside the export, written as notion.so links. */
  externalLinks: number
  /** CSV rows with no row in any exported table: they have no id, so they are not imported. */
  csvOnlyRows: number
}
export interface ConvertResult { pages: BundlePage[], files: BundleFile[], report: ConvertReport }

// ---------- ids ----------
const hex = (id: string) => id.replace(/-/g, '').toLowerCase()
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
/** Notion UUID → 26-char Crockford base32: the same 128 bits (scripts/notion/convert.ts uses the same mapping). */
export function sid(notionId: string): string {
  let n = BigInt('0x' + hex(notionId))
  let out = ''
  for (let i = 0; i < 26; i++) { out = CROCKFORD[Number(n & 31n)] + out; n >>= 5n }
  return out
}
/** FNV-1a 64-bit as hex: stable derived ids in Node and the browser alike (not a security hash). */
function fnv(s: string): string {
  let h = 0xcbf29ce484222325n
  for (const b of new TextEncoder().encode(s)) { h ^= BigInt(b); h = (h * 0x100000001b3n) & 0xffffffffffffffffn }
  return h.toString(16).padStart(16, '0')
}
export const short = (s: string) => fnv(s).slice(0, 12)
export const derivedSid = (s: string) => sid(fnv(s) + fnv('\u0001' + s))
const viewId = (block: string) => derivedSid(block + '/view')
const notionUrl = (id: string) => `https://www.notion.so/${hex(id)}`
/** What Notion writes in place of an empty title, in table cells of rows that have no page file. */
const UNTITLED = new Set(['无标题', '未命名', 'Untitled'])
const ID32 = /([0-9a-f]{32})(?:\.html)?(?:[?#].*)?$/

// ---------- hast helpers ----------
const isEl = (n: RootContent | ElementContent | Root | undefined, tag?: string): n is Element =>
  !!n && n.type === 'element' && (!tag || n.tagName === tag)
const classes = (el: Element): string[] => (el.properties.className as string[] | undefined) ?? []
const hasClass = (el: Element, c: string) => classes(el).includes(c)
const prop = (el: Element, name: string): string | undefined => {
  const v = el.properties[name]
  return v === undefined || v === null || v === false ? undefined : Array.isArray(v) ? v.join(' ') : String(v)
}
const kids = (el: Element | Root): Element[] => (el.children as RootContent[]).filter(c => isEl(c))
function textOf(n: Element | Root | ElementContent): string {
  if (n.type === 'text') return n.value
  if (n.type !== 'element' && n.type !== 'root') return ''
  return (n.children as ElementContent[]).map(textOf).join('')
}
function find(root: Element | Root, test: (el: Element) => boolean): Element | undefined {
  for (const c of kids(root)) { if (test(c)) return c; const f = find(c, test); if (f) return f }
}
function findAll(root: Element | Root, test: (el: Element) => boolean, out: Element[] = []): Element[] {
  for (const c of kids(root)) { if (test(c)) out.push(c); findAll(c, test, out) }
  return out
}

// ---------- markdown helpers (same escaping as scripts/notion/convert.ts) ----------
const PUNCT = /[\p{P}\p{S}\s]/u
export function escapeText(s: string) {
  return escapeLineStart(s.replace(/[\\`*_[\]<>~|$]/g, m => '\\' + m), /^/gm).replace(/:(?=[A-Za-z])/g, '\\:')
}
/** Escape a block marker (`#`, `>`, `+`, `-`, `1.`, `1)`) where `at` matches a line start. Digits cannot be escaped: the `.` or `)` is. */
export function escapeLineStart(md: string, at: RegExp) {
  const marker = new RegExp(`(?:${at.source})([#>+-]|\\d+[.)])(?=\\s|$)`, at.flags)
  return md.replace(marker, (m, k: string) => m.slice(0, m.length - k.length) + (/^\d/.test(k) ? k.slice(0, -1) + '\\' + k.slice(-1) : '\\' + k))
}
export function wrap(text: string, md: string, html: string) {
  // CommonMark flanking rules break `**…**` next to CJK punctuation or inner edge spaces; use HTML then.
  const lead = /^\s*/.exec(text)![0], trail = /\s*$/.exec(text)![0]
  const core = text.slice(lead.length, text.length - trail.length)
  if (!core) return text
  const unsafe = PUNCT.test(core[0]) || PUNCT.test(core.at(-1)!)
  return lead + (unsafe ? `<${html}>${core}</${html}>` : `${md}${core}${md}`) + trail
}
const attr = (v: string) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')}"`
export function container(name: string, inner: string, opts: { label?: string, attrs?: Record<string, string | number | undefined> } = {}) {
  const depth = Math.max(0, ...[...inner.matchAll(/^\s*(:{3,})/gm)].map(m => m[1].length))
  const fence = ':'.repeat(Math.max(3, depth + 1))
  const attrs = Object.entries(opts.attrs ?? {}).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${attr(String(v))}`).join(' ')
  return `${fence}${name}${opts.label !== undefined ? `[${opts.label}]` : ''}${attrs ? `{${attrs}}` : ''}\n${inner}\n${fence}`
}
export const indent = (s: string, pad: string) => s.split('\n').map(l => l ? pad + l : l).join('\n')
export const mdUrl = (u: string) => u.replace(/[()\s]/g, encodeURIComponent)
const COLORS = ['gray', 'brown', 'orange', 'yellow', 'teal', 'green', 'blue', 'purple', 'pink', 'red']
const LANG: Record<string, string> = { 'plain text': '', 'c++': 'cpp', 'c#': 'csharp', shell: 'bash' }
const VIDEO = /\.(mp4|mov|m4v|webm|ogv)$/i
const AUDIO = /\.(mp3|wav|m4a|aac|ogg|oga|flac)$/i
const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', heic: 'image/heic', bmp: 'image/bmp', ico: 'image/x-icon',
  mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', flac: 'audio/flac',
  pdf: 'application/pdf', zip: 'application/zip', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json', html: 'text/html',
}
export const mimeOf = (name: string) => MIME[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream'

// ---------- Notion database property types ----------
/** Header icon (app.notion.com/icons/<name>_gray.svg) → Notion property type, for rows without a page of their own. */
const ICON_TYPE: Record<string, string> = {
  font: 'title', description: 'text', hashtag: 'number', 'arrow-circle-down': 'select', list: 'multi_select', burst: 'status',
  calendar: 'date', friends: 'person', attachment: 'file', 'checkmark-square': 'checkbox', link: 'url', 'phone-call': 'phone_number',
  username: 'email', formula: 'formula', 'cursor-button': 'button', numero: 'auto_increment_id', 'map-pin-alternate': 'place',
  clock: 'created_time', 'user-circle': 'created_by',
}
const TEXTLIKE = new Set(['text', 'phone_number', 'email', 'place', 'location', 'person', 'created_by', 'last_edited_by', 'formula'])
function myoType(notionType: string): PropType | null {
  if (TEXTLIKE.has(notionType)) return 'text'
  switch (notionType) {
    case 'number': case 'auto_increment_id': return 'number'
    case 'select': case 'status': return 'select'
    case 'multi_select': return 'multi_select'
    case 'date': case 'created_time': case 'last_edited_time': return 'date'
    case 'checkbox': return 'checkbox'
    case 'url': return 'url'
    case 'file': return 'files'
    case 'relation': return 'relation'
    default: return null
  }
}
const optColor = (c: string | undefined) => c === 'teal' ? 'green' : c && COLORS.includes(c) ? c : 'gray'

// ---------- the export ----------
interface PageDoc { path: string, dir: string, id: string, article: Element, title: string }
/** `csvOf`: the table is only a link to this database's CSV (a workspace export), with no rows of its own. */
interface DbTable { block: string, host: PageDoc, title: string, table: Element, rows: { id: string, cells: Element[] }[], headers: { name: string, icon: string, key: string }[], csvOf?: string }
interface PropInfo { key: string, name: string, notionType: string, def: PropertyDef | null, options: Map<string, SelectOption> }
interface Db { id: string, host: PageDoc | null, title: string, page: PageDoc | null, tables: DbTable[], props: PropInfo[], byKey: Map<string, PropInfo>, byName: Map<string, PropInfo>, csv: string | null, view: string }

const dirname = (p: string) => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''
const basename = (p: string) => p.slice(p.lastIndexOf('/') + 1)
function joinPath(dir: string, rel: string): string {
  const parts = dir ? dir.split('/') : []
  for (const seg of rel.split('/')) {
    if (seg === '..') parts.pop()
    else if (seg && seg !== '.') parts.push(seg)
  }
  return normPath(parts.join('/'))
}
const isExternal = (href: string) => /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#') || href.startsWith('//')
/** A local href/src as an export path. Notion URL-encodes the path once; the file name itself may contain a literal `%`. */
function localPath(baseDir: string, href: string): string | null {
  if (!href || isExternal(href)) return null
  let decoded = href
  try { decoded = decodeURIComponent(href) } catch { /* keep as is */ }
  return joinPath(baseDir, decoded)
}

/** Minimal RFC 4180 CSV reader (quoted fields, doubled quotes, CRLF), BOM stripped. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], field = '', quoted = false
  const s = text.replace(/^﻿/, '')
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (quoted) {
      if (ch === '"') { if (s[i + 1] === '"') { field += '"'; i++ } else quoted = false }
      else field += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(field); field = '' }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(field); rows.push(row); row = []; field = '' }
    else field += ch
  }
  if (field || row.length) { row.push(field); rows.push(row) }
  return rows
}

export function convertNotionHtml(files: ExportFiles): ConvertResult {
  const report: ConvertReport = { pages: 0, collections: 0, files: 0, placeholders: {}, droppedProps: [], missingFiles: [], externalLinks: 0, csvOnlyRows: 0 }
  const bump = (k: string) => { report.placeholders[k] = (report.placeholders[k] ?? 0) + 1 }
  const decoder = new TextDecoder()

  // ---- files ----
  const bundleFiles: BundleFile[] = []
  const fileKeys = new Map<string, string>()
  /** `fk_…` placeholder for an export file, or null (reported) when the HTML points at a file the export lacks. */
  function fileRef(path: string): string | null {
    if (fileKeys.has(path)) return fileKeys.get(path)!
    if (!files.has(path)) { if (!report.missingFiles.includes(path)) report.missingFiles.push(path); return null }
    const key = 'fk_' + short(path)
    bundleFiles.push({ key, path, name: basename(path), mime: mimeOf(path) })
    fileKeys.set(path, key)
    return key
  }
  /** An image-ish reference (icon, cover, image block): `upload:<key>`, the external URL, or null. */
  function imageRef(baseDir: string, src: string | undefined): string | null {
    if (!src) return null
    const local = localPath(baseDir, src)
    if (local === null) return src.startsWith('/') ? 'https://www.notion.so' + src : src
    const key = fileRef(local)
    return key ? `${UPLOAD}${key}` : null
  }

  // ---- pages ----
  const docs: PageDoc[] = []
  const docById = new Map<string, PageDoc>()
  for (const [path, data] of files) {
    const m = /(?:^|\/)[^/]*?([0-9a-f]{32})\.html$/.exec(path)
    if (!m) continue
    const root = fromHtml(decoder.decode(data))
    const article = find(root, el => el.tagName === 'article' && hasClass(el, 'page'))
    // Attachments can be .html files too; a page is a Notion-id-named file with a page article.
    if (!article || hex(prop(article, 'id') ?? '') !== m[1]) continue
    const titleEl = find(article, el => hasClass(el, 'page-title'))
    const doc = { path, dir: dirname(path), id: m[1], article, title: titleEl ? textOf(titleEl).trim() : '' }
    docs.push(doc)
    docById.set(doc.id, doc)
  }
  docs.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  if (!docs.length) throw new Error('No Notion pages found: export with "HTML" format')

  // A page's children live in a folder named after its file (or, for clashing names, "<stem> <id[0:4]>-<id[-4:]>").
  const folderOwner = new Map<string, string>()
  for (const d of docs) {
    const stem = basename(d.path).replace(/ ?[0-9a-f]{32}\.html$/, '')
    for (const f of [`${stem} ${d.id.slice(0, 4)}-${d.id.slice(-4)}`, stem]) {
      const dir = joinPath(d.dir, f)
      if (!folderOwner.has(dir)) folderOwner.set(dir, d.id)
    }
  }

  // ---- databases ----
  const csvById = new Map<string, string>()
  for (const path of files.keys()) {
    const m = /([0-9a-f]{32})(_all)?\.csv$/.exec(path)
    if (m && (m[2] || !csvById.has(m[1]))) csvById.set(m[1], path)
  }
  const tables: DbTable[] = []
  for (const doc of docs) {
    const walk = (el: Element, block: string | null) => {
      for (const c of kids(el)) {
        if (c.tagName === 'table' && hasClass(c, 'collection-content')) {
          tables.push(readTable(doc, c, block ?? doc.id))
          continue
        }
        // A workspace export renders a database as a link to its CSV instead of a table (in a page's body for a
        // full-page database, in a collection-content block for an inline one).
        const csvBlock = c.tagName === 'a' ? csvLink(prop(c, 'href')) : null
        if (csvBlock) {
          tables.push(csvTable(doc, c, block ?? doc.id, csvBlock))
          continue
        }
        walk(c, c.tagName === 'div' && hasClass(c, 'collection-content') && prop(c, 'id') ? hex(prop(c, 'id')!) : block)
      }
    }
    walk(doc.article, null)
  }
  function csvLink(href: string | undefined): string | null {
    if (!href) return null
    let path = href
    try { path = decodeURIComponent(href) } catch { /* keep as written */ }
    return /([0-9a-f]{32})_all\.csv$/.exec(path)?.[1] ?? null
  }
  function blockTitle(host: PageDoc, block: string): string {
    const container = block === host.id ? null : find(host.article, el => hex(prop(el, 'id') ?? '') === block)
    const titleEl = container ? find(container, el => hasClass(el, 'collection-title')) : null
    return titleEl ? textOf(titleEl).trim() : host.title
  }
  /** A database exported as a CSV link: columns from the CSV header, rows from the pages in its folder. */
  function csvTable(host: PageDoc, link: Element, block: string, csvOf: string): DbTable {
    const header = csvById.has(csvOf) ? parseCsv(decoder.decode(files.get(csvById.get(csvOf)!)!))[0] ?? [] : []
    const headers = header.map((name, i) => ({ name: name.replace(/^\uFEFF/, '').trim(), icon: '', key: i === 0 ? 'title' : `name:${name.trim()}` }))
    return { block, host, title: blockTitle(host, block), table: link, rows: [], headers, csvOf }
  }
  function readTable(host: PageDoc, table: Element, block: string): DbTable {
    const headRow = find(table, el => el.tagName === 'tr')!
    const ths = kids(headRow).filter(c => c.tagName === 'th')
    const body = find(table, el => el.tagName === 'tbody')
    const rows = (body ? kids(body) : []).filter(tr => tr.tagName === 'tr' && prop(tr, 'id')).map(tr => ({ id: hex(prop(tr, 'id')!), cells: kids(tr).filter(c => c.tagName === 'td') }))
    // Cell classes `cell-<Notion property id>` name each column; a table without rows falls back to header names.
    const keys = rows[0]?.cells.map(td => classes(td).find(c => c.startsWith('cell-'))?.slice(5)) ?? []
    const headers = ths.map((th, i) => {
      const icon = /\/icons\/([a-z0-9-]+?)(?:_[a-z]+)?\.svg/.exec(prop(find(th, el => el.tagName === 'img') ?? th, 'src') ?? '')?.[1] ?? ''
      const name = textOf(th).trim()
      const key = keys[i] === 'title' || icon === 'font' ? 'title' : keys[i] ? `id:${keys[i]}` : `name:${name}`
      return { name, icon, key }
    })
    return { block, host, title: blockTitle(host, block), table, rows, headers }
  }

  const dbs = new Map<string, Db>()
  const rowOwner = new Map<string, string>()
  for (const t of tables) {
    // A CSV link inside another block is a linked view of the database the CSV belongs to (below).
    if (t.csvOf && t.csvOf !== t.block) continue
    const full = t.block === t.host.id
    if (!full && !csvById.has(t.block)) continue
    if (dbs.has(t.block)) continue
    const db: Db = {
      id: t.block, host: full ? null : t.host, page: full ? t.host : null, title: t.title, tables: [t], props: [], byKey: new Map(), byName: new Map(),
      csv: csvById.get(t.block) ?? null, view: viewId(t.block),
    }
    dbs.set(t.block, db)
    for (const r of t.rows) rowOwner.set(r.id, t.block)
  }
  // Linked views: tables whose rows all belong to one exported database.
  const linked = new Map<string, Db>()
  for (const t of tables) {
    if (dbs.has(t.block)) continue
    if (t.csvOf) { const db = dbs.get(t.csvOf); if (db) { db.tables.push(t); linked.set(t.block, db) } continue }
    const owner = t.rows.length && t.rows.every(r => rowOwner.get(r.id) === rowOwner.get(t.rows[0].id)) ? rowOwner.get(t.rows[0].id) : undefined
    if (owner) { const db = dbs.get(owner)!; db.tables.push(t); linked.set(t.block, db) }
  }

  // An inline database keeps its row files in a folder named after it, inside its host's folder. A page there that
  // no table lists (a row hidden by the exported view, a database template) still belongs to the database.
  for (const db of dbs.values()) {
    if (!db.host) continue
    for (const [dir, owner] of [...folderOwner]) {
      const folder = joinPath(dir, db.title)
      if (owner === db.host.id && !folderOwner.has(folder)) folderOwner.set(folder, db.id)
    }
  }
  for (const d of docs) {
    if (rowOwner.has(d.id) || dbs.has(d.id)) continue
    const owner = folderOwner.get(d.dir)
    if (owner && dbs.has(owner)) rowOwner.set(d.id, owner)
  }

  // Every page the export defines: page files, databases, and rows (which may have no file of their own).
  const known = new Set<string>([...docs.map(d => d.id), ...dbs.keys(), ...rowOwner.keys()])
  function pageLink(targetHex: string, text: string, mention: boolean): string {
    if (known.has(targetHex)) return mention ? `:page{#${sid(targetHex)}}` : `:page[${text}]{#${sid(targetHex)}}`
    report.externalLinks++
    return `[${text || 'Notion 页面'}](${notionUrl(targetHex)})`
  }

  const rowDocsOf = (db: Db) => [...rowOwner].filter(([, o]) => o === db.id).map(([r]) => docById.get(r)).filter(Boolean) as PageDoc[]

  // ---- schema ----
  function cellIcon(icon: string) { return ICON_TYPE[icon] ?? '' }
  for (const db of dbs.values()) {
    const add = (key: string, name: string, notionType: string) => {
      if (db.byKey.has(key) || (key.startsWith('name:') && db.byName.has(name))) return
      const info: PropInfo = { key, name, notionType, def: null, options: new Map() }
      db.props.push(info); db.byKey.set(key, info)
      if (!db.byName.has(name)) db.byName.set(name, info)
    }
    // Exact types from row pages' property tables, by property name.
    const typeByName = new Map<string, string>()
    for (const rd of rowDocsOf(db)) {
      for (const tr of findAll(rd.article, el => el.tagName === 'tr' && hasClass(el, 'property-row'))) {
        const type = classes(tr).find(c => c.startsWith('property-row-'))?.slice('property-row-'.length)
        const th = kids(tr).find(c => c.tagName === 'th')
        if (type && th) typeByName.set(textOf(th).trim(), type)
      }
    }
    for (const t of db.tables) {
      t.headers.forEach((h, i) => {
        if (h.key === 'title') return
        let type = typeByName.get(h.name) ?? cellIcon(h.icon)
        if (!type || type === 'text') {
          // Relation columns: page links in the cells (no sample of their header icon yet).
          if (t.rows.some(r => r.cells[i] && find(r.cells[i], el => el.tagName === 'a' && !!prop(el, 'dataNotionPageId')))) type = 'relation'
        }
        // A CSV column no row page shows (empty in every row) has no type to read: keep it as text.
        add(h.key, h.name, type || (t.csvOf ? 'text' : 'unknown'))
      })
    }
    for (const [name, type] of typeByName) add(`name:${name}`, name, type)
    if (db.csv) {
      const header = parseCsv(decoder.decode(files.get(db.csv)!))[0] ?? []
      for (const name of header.slice(1)) if (!db.byName.has(name)) add(`name:${name}`, name, 'text')
    }
  }
  // Defs after every database is known, so relations can resolve their target.
  for (const db of dbs.values()) {
    for (const p of db.props) {
      const type = myoType(p.notionType)
      const id = 'p_' + short(db.id + '/' + p.key)
      if (!type) { report.droppedProps.push(`${db.title}.${p.name} (${p.notionType})`); continue }
      if (type === 'relation') {
        let target: string | undefined
        for (const t of db.tables) {
          const i = t.headers.findIndex(h => h.key === p.key)
          for (const r of t.rows) {
            const a = r.cells[i] && find(r.cells[i], el => el.tagName === 'a' && !!prop(el, 'dataNotionPageId'))
            const owner = a ? rowOwner.get(hex(prop(a, 'dataNotionPageId')!)) : undefined
            if (owner) { target = owner; break }
          }
          if (target) break
        }
        for (const rd of target ? [] : rowDocsOf(db)) {
          for (const tr of findAll(rd.article, el => el.tagName === 'tr' && hasClass(el, 'property-row'))) {
            const th = kids(tr).find(c => c.tagName === 'th')
            if (!th || textOf(th).trim() !== p.name) continue
            const a = find(tr, el => el.tagName === 'a' && !!prop(el, 'dataNotionPageId'))
            const owner = a ? rowOwner.get(hex(prop(a, 'dataNotionPageId')!)) : undefined
            if (owner) { target = owner; break }
          }
          if (target) break
        }
        if (!target) { report.droppedProps.push(`${db.title}.${p.name} (relation to a database outside the export)`); continue }
        p.def = { id, name: p.name, type, target: sid(target), multiple: true }
        continue
      }
      p.def = { id, name: p.notionType === 'formula' ? `${p.name} (formula)` : p.name, type }
      if (type === 'select' || type === 'multi_select') p.def.options = []
    }
  }

  // ---- property values ----
  function option(p: PropInfo, span: Element): string {
    const name = textOf(span).trim()
    let o = p.options.get(name)
    if (!o) {
      const color = classes(span).find(c => c.startsWith('select-value-color-'))?.slice('select-value-color-'.length)
      o = { id: 'o_' + short(p.def!.id + '/' + name), name, color: optColor(color) }
      p.options.set(name, o); p.def!.options!.push(o)
    }
    return o.id
  }
  function cellValue(p: PropInfo, td: Element, baseDir: string): PropValue | undefined {
    const def = p.def!
    const text = () => textOf(td).trim()
    switch (def.type) {
      case 'text': {
        if (['person', 'created_by', 'last_edited_by'].includes(p.notionType)) {
          const names = findAll(td, el => hasClass(el, 'user')).map(u => textOf(u).trim()).filter(Boolean)
          return names.length ? names.join('、') : text() || undefined
        }
        // Keep page mentions as tokens, like text properties written in Myosotis.
        const parts: string[] = []
        const visit = (n: ElementContent) => {
          if (n.type === 'text') parts.push(n.value)
          else if (isEl(n)) {
            const pid = prop(n, 'dataNotionPageId')
            if (n.tagName === 'a' && pid) parts.push(known.has(hex(pid)) ? `:page{#${sid(pid)}}` : textOf(n).trim())
            else if (n.tagName !== 'img') n.children.forEach(visit)
          }
        }
        td.children.forEach(visit)
        const v = parts.join('').trim()
        return v || undefined
      }
      case 'number': {
        const t = text().replace(/[,\s]/g, '')
        const m = /-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/i.exec(t)
        return m ? Number(m[0]) : undefined
      }
      case 'checkbox': {
        const input = find(td, el => el.tagName === 'input')
        return input ? input.properties.checked === true || hasClass(input, 'checkbox-on') : undefined
      }
      case 'url': return text() || undefined
      case 'date': {
        const times = findAll(td, el => el.tagName === 'time').map(el => prop(el, 'dateTime')).filter(Boolean) as string[]
        if (times.length) return { start: times[0], ...(times[1] ? { end: times[1] } : {}) }
        return undefined
      }
      case 'select': {
        const span = find(td, el => hasClass(el, 'selected-value') || hasClass(el, 'status-value'))
        return span && textOf(span).trim() ? option(p, span) : undefined
      }
      case 'multi_select': {
        const ids = findAll(td, el => hasClass(el, 'selected-value')).filter(s => textOf(s).trim()).map(s => option(p, s))
        return ids.length ? ids : undefined
      }
      case 'files': {
        const keys: string[] = []
        for (const a of findAll(td, el => el.tagName === 'a')) {
          const local = localPath(baseDir, prop(a, 'href') ?? '')
          if (local === null) { report.droppedProps.push(`${def.name}: external file ${prop(a, 'href')}`); continue }
          const k = fileRef(local)
          if (k && !keys.includes(k)) keys.push(k)
        }
        return keys.length ? keys : undefined
      }
      case 'relation': {
        const ids = findAll(td, el => el.tagName === 'a' && !!prop(el, 'dataNotionPageId')).map(a => hex(prop(a, 'dataNotionPageId')!)).filter(id => known.has(id)).map(sid)
        return ids.length ? [...new Set(ids)] : undefined
      }
    }
  }
  function csvRows(db: Db): Map<string, Record<string, string>> {
    const out = new Map<string, Record<string, string>>()
    if (!db.csv) return out
    const [header, ...rows] = parseCsv(decoder.decode(files.get(db.csv)!))
    const counts = new Map<string, number>()
    for (const r of rows) counts.set(r[0] ?? '', (counts.get(r[0] ?? '') ?? 0) + 1)
    const titles = new Set(db.tables[0].rows.length ? db.tables[0].rows.map(r => rowTitle(r.id, db)) : rowDocsOf(db).map(d => d.title))
    for (const r of rows) {
      if (!r.length || (r.length === 1 && !r[0])) continue
      if (!titles.has(r[0] ?? '')) { report.csvOnlyRows++; continue }
      if (counts.get(r[0] ?? '') !== 1) continue
      out.set(r[0] ?? '', Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])))
    }
    return out
  }
  /** Row ids in the CSV's order (a database exported as a CSV link), matched to row pages by title. */
  function csvOrder(db: Db): string[] {
    if (!db.csv) return []
    const byTitle = new Map<string, string[]>()
    for (const d of rowDocsOf(db)) byTitle.set(d.title, [...(byTitle.get(d.title) ?? []), d.id])
    const order: string[] = []
    for (const r of parseCsv(decoder.decode(files.get(db.csv)!)).slice(1)) {
      const id = byTitle.get(r[0] ?? '')?.shift()
      if (id) order.push(id)
    }
    return order
  }
  function rowTitle(rowId: string, db: Db): string {
    const doc = docById.get(rowId)
    if (doc) return doc.title
    for (const t of db.tables) {
      const r = t.rows.find(x => x.id === rowId)
      const i = t.headers.findIndex(h => h.key === 'title')
      if (r && i >= 0 && r.cells[i]) { const title = textOf(r.cells[i]).trim(); return UNTITLED.has(title) ? '' : title }
    }
    return ''
  }
  function rowProps(rowId: string, db: Db, csv: Map<string, Record<string, string>>): Props {
    const out: Props = {}
    const set = (p: PropInfo | undefined, v: PropValue | undefined) => { if (p?.def && v !== undefined && !(p.def.id in out)) out[p.def.id] = v }
    for (const t of db.tables) {
      const r = t.rows.find(x => x.id === rowId)
      if (!r) continue
      t.headers.forEach((h, i) => {
        const p = db.byKey.get(h.key)
        if (p?.def && r.cells[i]) set(p, cellValue(p, r.cells[i], t.host.dir))
      })
    }
    const doc = docById.get(rowId)
    if (doc) {
      for (const tr of findAll(doc.article, el => el.tagName === 'tr' && hasClass(el, 'property-row'))) {
        const th = kids(tr).find(c => c.tagName === 'th'), td = kids(tr).find(c => c.tagName === 'td')
        const p = th ? db.byName.get(textOf(th).trim()) : undefined
        if (p?.def && td) set(p, cellValue(p, td, doc.dir))
      }
    }
    const fromCsv = csv.get(rowTitle(rowId, db))
    if (fromCsv) for (const p of db.props) if (p.key.startsWith('name:') && p.def?.type === 'text' && p.notionType === 'text' && fromCsv[p.name]) set(p, fromCsv[p.name])
    return out
  }

  // ---- bodies ----
  interface Ctx { dir: string, refs: string[] }
  const placeholder = (type: string, id?: string, extra = '') => { bump(type); return `::notion{type=${attr(type)}${id ? ` id=${attr(id)}` : ''}${extra}}` }

  function inline(nodes: ElementContent[], ctx: Ctx): string {
    return nodes.map(n => inlineOne(n, ctx)).join('')
  }
  function inlineOne(n: ElementContent, ctx: Ctx): string {
    if (n.type === 'text') return escapeText(n.value).replace(/\n/g, '\\\n')
    if (!isEl(n)) return ''
    const inner = () => inline(n.children, ctx)
    switch (n.tagName) {
      case 'br': return '\\\n'
      case 'strong': case 'b': return wrap(inner(), '**', 'strong')
      case 'em': case 'i': return wrap(inner(), '*', 'em')
      case 'del': case 's': return wrap(inner(), '~~', 'del')
      case 'u': return `<u>${inner()}</u>`
      case 'code': return '`' + textOf(n).replace(/`/g, 'ˋ') + '`'
      case 'img': {
        if (hasClass(n, 'icon')) return ''
        const ref = imageRef(ctx.dir, prop(n, 'src'))
        return ref ? `![](${mdUrl(ref)})` : ''
      }
      case 'mark': {
        // Nested marks (text colour inside a background, or the other way round) become one span.
        const cls: string[] = []
        let cur: Element = n
        for (;;) {
          const m = classes(cur).find(c => c.startsWith('highlight-'))?.slice('highlight-'.length) ?? ''
          const bg = m.endsWith('_background')
          const color = m.replace('_background', '')
          if (COLORS.includes(color)) cls.push(bg ? `bg-${color}` : `c-${color}`)
          const only = cur.children.length === 1 && isEl(cur.children[0], 'mark') ? cur.children[0] as Element : null
          if (!only) break
          cur = only
        }
        const body = inline(cur.children, ctx)
        return cls.length ? `:span[${body}]{${cls.map(c => '.' + c).join(' ')}}` : body
      }
      case 'a': {
        const label = () => inline(n.children, ctx).trim()
        const pid = prop(n, 'dataNotionPageId')
        const href = prop(n, 'href') ?? ''
        if (pid) { ctx.refs.push(hex(pid)); return pageLink(hex(pid), label(), true) }
        const m = ID32.exec(href)
        if (m && (/notion\.(so|site|com)\//.test(href) || (!isExternal(href) && href.endsWith('.html')))) { ctx.refs.push(m[1]); return pageLink(m[1], label(), false) }
        const local = localPath(ctx.dir, href)
        if (local !== null) { const k = fileRef(local); return k ? `[${label()}](${UPLOAD}${k})` : label() }
        return href ? `[${label()}](${mdUrl(href)})` : label()
      }
      case 'span': {
        if (hasClass(n, 'notion-text-equation-token') || find(n, el => el.tagName === 'annotation')) {
          const tex = find(n, el => el.tagName === 'annotation' && prop(el, 'encoding') === 'application/x-tex')
          if (tex) return `$${textOf(tex)}$`
        }
        if (/border-bottom/.test(prop(n, 'style') ?? '')) return `<u>${inner()}</u>`
        if (hasClass(n, 'user')) return escapeText('@' + textOf(n).trim())
        return inner()
      }
      default: return inner()
    }
  }
  /** A heading's text without a bold wrapper Notion adds when the whole heading was bolded. */
  function headingText(el: Element, ctx: Ctx): string {
    const only = el.children.length === 1 && isEl(el.children[0], 'strong') ? el.children[0] as Element : el
    return inline(only.children, ctx).trim()
  }

  const BLOCK_TAGS = new Set(['ul', 'ol', 'div', 'p', 'details', 'figure', 'table', 'blockquote', 'aside', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'nav'])
  type ListKind = 'ul' | 'ol' | 'todo'
  function blocks(nodes: (RootContent | ElementContent)[], ctx: Ctx): string {
    let out = ''
    let prev: ListKind | null = null
    for (const n of nodes) {
      if (!isEl(n)) continue
      const r = block(n, ctx)
      if (r === null || r.md === '') { continue }
      const tight = r.list && r.list === prev
      out += (out ? (tight ? '\n' : '\n\n') : '') + r.md
      prev = r.list ?? null
    }
    return out
  }
  function listItem(li: Element, kind: ListKind, n: number, ctx: Ctx): string {
    const inl: ElementContent[] = []
    const rest: Element[] = []
    let checked = false
    for (const c of li.children) {
      if (c.type === 'element' && c.tagName === 'input') { checked = c.properties.checked === true || hasClass(c, 'checkbox-on'); continue }
      if (isEl(c) && (BLOCK_TAGS.has(c.tagName) || rest.length)) rest.push(c)
      else inl.push(c)
    }
    const head = inline(inl, ctx).trim()
    const body = blocks(rest, ctx)
    const marker = kind === 'ol' ? `${n}. ` : kind === 'todo' ? `- [${checked ? 'x' : ' '}] ` : '- '
    return marker + head + (body ? '\n' + indent(body, ' '.repeat(kind === 'ol' ? 3 : 2)) : '')
  }
  function block(el: Element, ctx: Ctx): { md: string, list?: ListKind } | null {
    const id = prop(el, 'id')
    const md = (s: string | null) => s === null ? null : { md: s }
    switch (el.tagName) {
      case 'script': case 'link': case 'style': case 'br': case 'header': return null
      case 'p': {
        // Notion writes an empty paragraph as `<p>\n</p>`; it is spacing, not a line break.
        const text = inline(el.children, ctx).trim()
        return md(text.replace(/\\$/, '').trim() ? text : null)
      }
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
        return md(`${'#'.repeat(Math.min(4, Number(el.tagName[1])))} ${headingText(el, ctx)}`)
      case 'ul': case 'ol': {
        if (hasClass(el, 'toggle')) return md(blocks(kids(el).flatMap(li => li.children), ctx))
        const kind: ListKind = hasClass(el, 'to-do-list') ? 'todo' : el.tagName === 'ol' ? 'ol' : 'ul'
        const start = Number(prop(el, 'start') ?? 1) || 1
        return { md: kids(el).filter(li => li.tagName === 'li').map((li, i) => listItem(li, kind, start + i, ctx)).join('\n'), list: kind }
      }
      case 'details': {
        const summary = kids(el).find(c => c.tagName === 'summary')
        const content = kids(el).filter(c => c !== summary)
        const body = blocks(content.length === 1 && hasClass(content[0], 'indented') ? content[0].children : content, ctx)
        const h = summary && kids(summary).find(c => /^h[1-6]$/.test(c.tagName))
        if (h) return md(container('toggle', body, { label: headingText(h, ctx), attrs: { heading: Math.min(4, Number(h.tagName[1])) } }))
        return md(container('toggle', body, { label: summary ? inline(summary.children, ctx).trim() : '' }))
      }
      case 'aside': {
        if (!hasClass(el, 'callout')) return md(blocks(el.children, ctx))
        const [iconBox, ...rest] = kids(el)
        let icon = prop(el, 'dataNotionCalloutIcon')
        if (!icon && iconBox) {
          const img = find(iconBox, c => c.tagName === 'img')
          icon = (img && imageRef(ctx.dir, prop(img, 'src'))) || find(iconBox, c => !!prop(c, 'dataEmoji'))?.properties.dataEmoji as string | undefined
        }
        const color = prop(el, 'dataNotionCalloutBackground') ?? classes(el).find(c => c.startsWith('block-color-'))?.slice('block-color-'.length)
        const inner = rest.length === 1 && rest[0].tagName === 'div' ? rest[0].children : rest
        return md(container('callout', blocks(inner, ctx), { attrs: { icon, color } }))
      }
      case 'blockquote': {
        const body = kids(el).some(c => BLOCK_TAGS.has(c.tagName)) ? blocks(el.children, ctx) : inline(el.children, ctx).trim()
        return md(body.split('\n').map(l => '> ' + l).join('\n'))
      }
      case 'hr': return md('---')
      case 'pre': return md(code(el, null))
      case 'nav': return md(hasClass(el, 'table_of_contents') ? '::toc' : placeholder('html:nav', id))
      case 'table': return md(hasClass(el, 'simple-table') ? simpleTable(el, ctx) : placeholder('html:table', id))
      case 'figure': return md(figure(el, ctx))
      case 'div': {
        if (hasClass(el, 'column-list')) {
          return md(container('columns', kids(el).filter(c => hasClass(c, 'column')).map(c => {
            const ratio = Number(prop(c, 'dataNotionColumnRatio'))
            return container('column', blocks(c.children, ctx), { attrs: { ratio: Number.isFinite(ratio) && ratio > 0 ? Math.round(ratio * 1e4) / 1e4 : undefined } })
          }).join('\n\n')))
        }
        if (hasClass(el, 'tab') && prop(el, 'dataNotionTabContainer') !== undefined) {
          return md(container('tabs', kids(el).filter(c => c.tagName === 'details').map(d => {
            const summary = kids(d).find(c => c.tagName === 'summary')
            const content = kids(d).filter(c => c !== summary)
            return container('tab', blocks(content.length === 1 && hasClass(content[0], 'indented') ? content[0].children : content, ctx), { label: summary ? inline(summary.children, ctx).trim() : '' })
          }).join('\n\n')))
        }
        if (hasClass(el, 'collection-content') && id) return md(embedView(hex(id), ctx))
        // The table of a full-page database: the page is the collection itself.
        if (hasClass(el, 'collection-content-wrapper')) return null
        return md(blocks(el.children, ctx))
      }
      default:
        return md(placeholder(`html:${el.tagName}`, id))
    }
  }
  function code(pre: Element, caption: string | null): string {
    const codeEl = find(pre, c => c.tagName === 'code') ?? pre
    const text = textOf(codeEl).replace(/\n$/, '')
    const raw = (prop(pre, 'dataNotionCodeSyntax') ?? classes(codeEl).find(c => c.startsWith('language-'))?.slice(9) ?? '').toLowerCase()
    const lang = LANG[raw] ?? raw.replace(/\s+/g, '')
    const ticks = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map(m => m[0].length + 1)))
    return `${ticks}${lang}${caption ? ` title=${attr(caption)}` : ''}\n${text}\n${ticks}`
  }
  function simpleTable(table: Element, ctx: Ctx): string {
    const thead = find(table, c => c.tagName === 'thead')
    const trs = findAll(table, c => c.tagName === 'tr')
    if (!trs.length) return ''
    const cell = (c: Element) => inline(c.children, ctx).trim().replace(/\|/g, '\\|').replace(/\\\n/g, '<br>').replace(/\n/g, '<br>')
    const rows = trs.map(tr => kids(tr).filter(c => c.tagName === 'td' || c.tagName === 'th'))
    const width = Math.max(...rows.map(r => r.length))
    const line = (cells: string[]) => `| ${[...cells, ...Array(width - cells.length).fill('')].join(' | ')} |`
    const head = thead ? rows[0].map(cell) : Array(width).fill('')
    const body = (thead ? rows.slice(1) : rows)
    const md = [line(head), `|${' --- |'.repeat(width)}`, ...body.map(r => line(r.map(cell)))].join('\n')
    return body.some(r => r[0]?.tagName === 'th') ? container('table', md, { attrs: { 'row-header': 'true' } }) : md
  }
  function figure(el: Element, ctx: Ctx): string | null {
    const id = prop(el, 'id')
    const caption = find(el, c => c.tagName === 'figcaption')
    const captionText = caption ? textOf(caption).trim() : ''
    if (hasClass(el, 'image')) {
      const img = find(el, c => c.tagName === 'img')
      const src = img && prop(img, 'src')
      const ref = imageRef(ctx.dir, src)
      if (!ref) return placeholder('image', id, src ? ` src=${attr(src)}` : '')
      return `![${caption ? inline(caption.children, ctx).trim() : ''}](${mdUrl(ref)})`
    }
    if (hasClass(el, 'link-to-page')) {
      const a = find(el, c => c.tagName === 'a')
      const pid = a && (prop(a, 'dataNotionPageId') ?? ID32.exec(prop(a, 'href') ?? '')?.[1])
      if (!a || !pid) return placeholder('link_to_page', id)
      ctx.refs.push(hex(pid))
      return pageLink(hex(pid), escapeText(textOf(a).trim()), true)
    }
    if (hasClass(el, 'equation')) return '```math\n' + (prop(el, 'dataNotionEquation') ?? '') + '\n```'
    const pre = find(el, c => c.tagName === 'pre')
    if (pre) return code(pre, captionText || null)
    const bookmark = find(el, c => c.tagName === 'a' && hasClass(c, 'bookmark'))
    if (bookmark) {
      const pick = (cls: string) => { const e = find(bookmark, c => hasClass(c, cls)); return e ? textOf(e).trim() : '' }
      const icon = find(bookmark, c => hasClass(c, 'bookmark-icon'))
      const cover = find(bookmark, c => hasClass(c, 'bookmark-image'))
      const parts = [['url', prop(bookmark, 'href') ?? ''], ['title', pick('bookmark-title')], ['description', pick('bookmark-description')],
        ['icon', icon ? prop(icon, 'src') ?? '' : ''], ['cover', cover ? prop(cover, 'src') ?? '' : ''], ['caption', captionText]]
      return `::bookmark{${parts.filter(([, v]) => v).map(([k, v]) => `${k}=${attr(v)}`).join(' ')}}`
    }
    const source = find(el, c => hasClass(c, 'source'))
    const a = source && find(source, c => c.tagName === 'a')
    if (a) {
      const href = prop(a, 'href') ?? ''
      const local = localPath(ctx.dir, href)
      const name = prop(a, 'dataNotionFileAlias') || textOf(a).trim().replace(/^attachment:[0-9a-f-]+:/, '') || basename(local ?? href)
      if (local === null) return VIDEO.test(href.split('?')[0]) ? `::video{src=${attr(href)}}` : `::embed{src=${attr(href)}}`
      const key = fileRef(local)
      if (!key) return placeholder('file', id, ` src=${attr(href)}`)
      if (VIDEO.test(local)) return `::video{src="${UPLOAD}${key}"${captionText ? ` caption=${attr(captionText)}` : ''}}`
      if (AUDIO.test(local)) return `::audio{src="${UPLOAD}${key}"}`
      return `[${escapeText(name)}](${UPLOAD}${key})`
    }
    return placeholder('html:figure', id)
  }
  function embedView(block: string, ctx: Ctx): string {
    const db = dbs.get(block)
    if (db && db.host) { ctx.refs.push(block); return `::view{#${db.view}}` }
    if (linked.has(block)) return `::view{#${viewId(block)}}`
    return placeholder('collection_view', block)
  }

  // ---- assemble ----
  const out = new Map<string, BundlePage & { hint: string[] }>()
  const pageHeader = (doc: PageDoc): Props => {
    const p: Props = {}
    const header = find(doc.article, c => c.tagName === 'header')
    if (!header) return p
    const iconBox = find(header, c => hasClass(c, 'page-header-icon'))
    const emoji = iconBox && find(iconBox, c => !!prop(c, 'dataEmoji'))
    const iconImg = iconBox && find(iconBox, c => c.tagName === 'img')
    const icon = emoji ? prop(emoji, 'dataEmoji') : iconImg ? imageRef(doc.dir, prop(iconImg, 'src')) : prop(doc.article, 'dataNotionPageIcon')
    if (icon) p['sys.icon'] = icon
    const cover = find(header, c => hasClass(c, 'page-cover-image'))
    const coverRef = cover && imageRef(doc.dir, prop(cover, 'src'))
    if (coverRef) {
      p['sys.cover'] = coverRef
      const y = /object-position:\s*center\s+([\d.]+)%/.exec(prop(cover!, 'style') ?? '')
      if (y) p['sys.cover_position'] = Math.round((1 - Number(y[1]) / 100) * 1000) / 1000
    }
    const desc = find(header, c => hasClass(c, 'page-description'))
    if (desc && textOf(desc).trim()) p['sys.description'] = textOf(desc).trim()
    return p
  }
  const bodyOf = (doc: PageDoc) => {
    const ctx: Ctx = { dir: doc.dir, refs: [] }
    const body = find(doc.article, c => hasClass(c, 'page-body'))
    return { main: body ? blocks(body.children, ctx) : '', refs: ctx.refs }
  }
  const parentOfDoc = (doc: PageDoc): string | null => {
    const owner = rowOwner.get(doc.id)
    if (owner && owner !== doc.id) return owner
    for (let dir = doc.dir; dir; dir = dirname(dir)) {
      const p = folderOwner.get(dir)
      if (p && p !== doc.id) return p
    }
    return null
  }
  for (const doc of docs) {
    const db = dbs.get(doc.id)
    const header = pageHeader(doc)
    const { main, refs } = db ? { main: '', refs: [] } : bodyOf(doc)
    const owner = rowOwner.get(doc.id)
    const props = { ...(owner ? rowProps(doc.id, dbs.get(owner)!, csvRows(dbs.get(owner)!)) : {}), ...header }
    out.set(doc.id, { id: sid(doc.id), parentId: null, kind: db ? 'collection' : 'page', title: doc.title, main, props, hint: refs })
  }
  for (const db of dbs.values()) {
    const csv = csvRows(db)
    if (!out.has(db.id)) out.set(db.id, { id: sid(db.id), parentId: null, kind: 'collection', title: db.title, main: '', props: {}, hint: [] })
    const page = out.get(db.id)!
    page.kind = 'collection'
    page.schema = { properties: db.props.map(p => p.def).filter((d): d is PropertyDef => !!d) }
    // One table view per exported table: the database's own, then each linked view of it.
    page.views = db.tables.map((t, i): ViewDef => ({
      id: viewId(t.block), name: i === 0 ? '表格' : `表格（${t.host.title || '链接视图'}）`, type: 'table', filters: [], sorts: [],
      columns: t.headers.map(h => db.byKey.get(h.key)?.def?.id).filter((x): x is string => !!x),
    }))
    page.hint = db.tables[0].rows.length ? db.tables[0].rows.map(r => r.id) : csvOrder(db)
    for (const r of db.tables[0].rows) {
      if (out.has(r.id)) { out.get(r.id)!.props = { ...rowProps(r.id, db, csv), ...out.get(r.id)!.props }; continue }
      out.set(r.id, { id: sid(r.id), parentId: null, kind: 'page', title: rowTitle(r.id, db), main: '', props: rowProps(r.id, db, csv), hint: [] })
    }
  }
  // Parents.
  const byHex = new Map([...out].map(([h, p]) => [p.id, h]))
  for (const [h, p] of out) {
    const doc = docById.get(h)
    const db = dbs.get(h)
    let parent: string | null = null
    if (rowOwner.has(h) && rowOwner.get(h) !== h) parent = rowOwner.get(h)!
    else if (db?.host) parent = db.host.id
    else if (doc) parent = parentOfDoc(doc)
    p.parentId = parent && out.has(parent) ? sid(parent) : null
  }
  // Order: children in the order the parent shows them (rows in table order), the rest by path.
  const childrenOf = new Map<string | null, string[]>()
  for (const [h, p] of out) {
    const parent = p.parentId ? byHex.get(p.parentId)! : null
    childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), h])
  }
  const base = Date.now() - 10_000_000
  const sorted: BundlePage[] = []
  const visit = (parent: string | null) => {
    const list = childrenOf.get(parent) ?? []
    const hint = parent ? out.get(parent)!.hint : []
    const rank = (h: string) => { const i = hint.indexOf(h); return i < 0 ? 1e9 : i }
    const pathOf = (h: string) => docById.get(h)?.path ?? '￿' + h
    list.sort((a, b) => rank(a) - rank(b) || (pathOf(a) < pathOf(b) ? -1 : pathOf(a) > pathOf(b) ? 1 : 0))
    list.forEach((h, i) => {
      const { hint: _h, ...page } = out.get(h)!
      sorted.push(parent ? { ...page, sortKey: ulid(base + i) } : page)
      visit(h)
    })
  }
  visit(null)

  report.pages = sorted.length
  report.collections = sorted.filter(p => p.kind === 'collection').length
  report.files = bundleFiles.length
  return { pages: sorted, files: bundleFiles, report }
}
