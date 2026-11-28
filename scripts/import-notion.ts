// Development helper: pull Notion data sources through the `ntn` CLI (public API JSON, not Notion's
// markdown export, which drops information), convert them, and POST the bundle to /api/dev/import.
//
// Usage: bunx tsx scripts/import-notion.ts <out.json> <dataSourceId>... [--rows N]
// Then:  POST the file to /api/dev/import with an admin session (see scripts/dev-import.py style).
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { ulid } from 'ulid'
import type { CollectionSchema, PropertyDef, Props, ViewDef } from '../src/shared/model'
import { OPTION_COLORS, SYS } from '../src/shared/model'

const args = process.argv.slice(2)
const out = args[0]
const rowsIdx = args.indexOf('--rows')
const maxRows = rowsIdx >= 0 ? Number(args[rowsIdx + 1]) : 40
const dsIds = args.slice(1).filter((a, i, all) => a !== '--rows' && all[i] !== '--rows' && all[i - 1] !== '--rows')

type Json = any

function ntn(path: string, body?: unknown): Json {
  const argv = ['api', path]
  if (body !== undefined) argv.push('-X', 'POST', '--data', JSON.stringify(body))
  for (let attempt = 0; ; attempt++) {
    try {
      // ntn reads stdin when it is not a TTY; an inherited pipe makes every call hang forever.
      return JSON.parse(execFileSync('ntn', argv, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 }))
    } catch (e) {
      if (attempt >= 3) throw e
      execFileSync('sleep', [String(2 * (attempt + 1))])
    }
  }
}

const short = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 10)
const norm = (id: string) => id.replace(/-/g, '')

interface PageOut {
  id: string, parentId: string | null, kind: 'page' | 'collection', title: string, main: string,
  props?: Props, schema?: CollectionSchema, views?: ViewDef[], createdAt?: number
}
const pages: PageOut[] = []
const files: { key: string, name: string, mime: string, base64: string }[] = []
const idMap = new Map<string, string>() // notion page id (no dashes) -> our id

function ourId(notionId: string) {
  const k = norm(notionId)
  if (!idMap.has(k)) idMap.set(k, ulid())
  return idMap.get(k)!
}

// ---- rich text & blocks → markdown ----

function escapeMd(s: string) {
  return s.replace(/([\\`*_[\]<>])/g, '\\$1')
}

function richText(rt: Json[] = []): string {
  return rt.map(r => {
    if (r.type === 'mention' && r.mention?.type === 'page') {
      const k = norm(r.mention.page.id)
      return idMap.has(k) ? `:page{#${idMap.get(k)}}` : escapeMd(r.plain_text)
    }
    if (r.type === 'equation') return `$${r.equation.expression}$`
    let text = escapeMd(r.plain_text ?? '')
    if (!text.trim()) return text
    const a = r.annotations ?? {}
    if (a.code) text = '`' + (r.plain_text ?? '').replace(/`/g, '') + '`'
    if (a.bold) text = `**${text}**`
    if (a.italic) text = `*${text}*`
    if (a.strikethrough) text = `~~${text}~~`
    if (a.underline) text = `<u>${text}</u>`
    const href = r.href ?? r.text?.link?.url
    if (href) {
      const m = /notion\.so\/(?:.*-)?([0-9a-f]{32})/.exec(href)
      if (m && idMap.has(m[1])) return `:page[${text}]{#${idMap.get(m[1])}}`
      text = `[${text}](${href})`
    }
    return text
  }).join('')
}

function children(blockId: string): Json[] {
  const outList: Json[] = []
  let cursor: string | undefined
  do {
    const res = ntn(`v1/blocks/${blockId}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ''}`)
    outList.push(...res.results)
    cursor = res.has_more ? res.next_cursor : undefined
  } while (cursor)
  return outList
}

async function fileBlock(b: Json, caption: string): Promise<string> {
  const data = b[b.type]
  const url: string = data.type === 'external' ? data.external.url : data.file?.url
  if (!url) return ''
  if (data.type === 'external') return b.type === 'image' ? `![${caption}](${url})` : `[${caption || url}](${url})`
  try {
    const res = await fetch(url)
    if (!res.ok) throw new Error(String(res.status))
    const buf = Buffer.from(await res.arrayBuffer())
    const key = 'fk_' + short(url.split('?')[0])
    const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'file')
    files.push({ key, name, mime: res.headers.get('content-type') ?? 'application/octet-stream', base64: buf.toString('base64') })
    return b.type === 'image' ? `![${caption}](file:${key})` : `[${caption || name}](file:${key})`
  } catch (e) {
    console.warn('file download failed, keeping link', String(e))
    return `![${caption}](${url})`
  }
}

async function blocksToMd(blocks: Json[], depth: number, parentOurId: string): Promise<string> {
  const lines: string[] = []
  let listIndex = 0
  for (const b of blocks) {
    const d = b[b.type] ?? {}
    const text = richText(d.rich_text)
    const indent = '  '.repeat(depth)
    const kids = b.has_children && !['child_page', 'child_database', 'table', 'synced_block'].includes(b.type) ? children(b.id) : []
    const sub = async (extraDepth = 1) => kids.length ? '\n' + await blocksToMd(kids, depth + extraDepth, parentOurId) : ''
    listIndex = b.type === 'numbered_list_item' ? listIndex + 1 : 0
    switch (b.type) {
      case 'paragraph': lines.push(indent + text + await sub()); break
      case 'heading_1': lines.push(`# ${text}`); break
      case 'heading_2': lines.push(`## ${text}`); break
      case 'heading_3': lines.push(`### ${text}`); break
      case 'bulleted_list_item': lines.push(`${indent}- ${text}${await sub()}`); break
      case 'numbered_list_item': lines.push(`${indent}${listIndex}. ${text}${await sub()}`); break
      case 'to_do': lines.push(`${indent}- [${d.checked ? 'x' : ' '}] ${text}${await sub()}`); break
      case 'quote': lines.push(text.split('\n').map(l => `> ${l}`).join('\n') + (kids.length ? '\n' + (await blocksToMd(kids, 0, parentOurId)).split('\n').map(l => `> ${l}`).join('\n') : '')); break
      case 'callout': lines.push(`:::callout\n${text}${kids.length ? '\n\n' + await blocksToMd(kids, 0, parentOurId) : ''}\n:::`); break
      case 'toggle': lines.push(`<details>\n<summary>${text}</summary>\n\n${kids.length ? await blocksToMd(kids, 0, parentOurId) : ''}\n\n</details>`); break
      case 'code': lines.push('```' + (d.language === 'plain text' ? '' : d.language ?? '') + '\n' + (d.rich_text ?? []).map((r: Json) => r.plain_text).join('') + '\n```'); break
      case 'divider': lines.push('---'); break
      case 'equation': lines.push(`$$\n${d.expression}\n$$`); break
      case 'image': case 'file': case 'pdf': case 'video': case 'audio':
        lines.push(await fileBlock(b, richText(d.caption).replace(/\n/g, ' '))); break
      case 'bookmark': case 'embed': case 'link_preview': lines.push(`<${d.url}>`); break
      case 'table': {
        const rows = children(b.id).map(r => (r.table_row.cells as Json[][]).map(c => richText(c).replace(/\|/g, '\\|').replace(/\n/g, '<br>')))
        if (rows.length) {
          const width = rows[0].length
          lines.push([`| ${rows[0].join(' | ')} |`, `|${' --- |'.repeat(width)}`, ...rows.slice(1).map(r => `| ${r.join(' | ')} |`)].join('\n'))
        }
        break
      }
      case 'column_list': case 'column': case 'synced_block': {
        const inner = b.type === 'synced_block' && d.synced_from ? [] : (b.has_children ? children(b.id) : [])
        if (inner.length) lines.push(await blocksToMd(inner, depth, parentOurId))
        break
      }
      case 'child_page': {
        const id = ourId(b.id)
        lines.push(`:page{#${id}}`)
        await importPage(b.id, parentOurId === '' ? null : parentOurId, depth)
        break
      }
      case 'child_database': lines.push(`> （子数据库「${d.title}」未导入）`); break
      case 'table_of_contents': case 'breadcrumb': break
      default: lines.push(`> （不支持的 Notion 块：${b.type}）`)
    }
  }
  return lines.filter(l => l !== '').join('\n\n')
}

// Child pages nested inside a body become our child pages.
async function importPage(notionId: string, _parentOfParent: string | null, depth: number) {
  if (depth > 2) return
  const page = ntn(`v1/pages/${notionId}`)
  const id = ourId(notionId)
  const parent = page.parent?.page_id ? ourId(page.parent.page_id) : null
  const titleProp = Object.values(page.properties ?? {}).find((p: Json) => p.type === 'title') as Json
  const title = titleProp ? (titleProp.title as Json[]).map(r => r.plain_text).join('') : '未命名'
  const entry: PageOut = { id, parentId: parent, kind: 'page', title, main: '', createdAt: Date.parse(page.created_time) }
  pages.push(entry)
  entry.main = await blocksToMd(children(notionId), 0, id)
}

// ---- data sources → collections ----

function optionList(opts: Json[] = []) {
  return opts.map((o, i) => ({ id: 'o_' + short(o.name), name: o.name, color: OPTION_COLORS.includes(o.color) ? o.color : OPTION_COLORS[i % OPTION_COLORS.length] }))
}

async function main() {
  const root = ulid()
  pages.push({ id: root, parentId: null, kind: 'page', title: 'Notion 导入', main: '从 Notion 导入的测试数据。' })

  const sources = dsIds.map(id => ({ id, ds: ntn(`v1/data_sources/${id}`), colId: ulid() }))
  const colByDs = new Map(sources.map(s => [norm(s.id), s.colId]))

  // Pre-assign ids for every row so relations and mentions can point forward.
  const rowsByDs = new Map<string, Json[]>()
  for (const s of sources) {
    const rows: Json[] = []
    let cursor: string | undefined
    do {
      const res = ntn(`v1/data_sources/${s.id}/query`, { page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) })
      rows.push(...res.results)
      cursor = res.has_more && rows.length < maxRows ? res.next_cursor : undefined
    } while (cursor)
    rowsByDs.set(s.id, rows.slice(0, maxRows))
    for (const r of rows.slice(0, maxRows)) ourId(r.id)
  }

  for (const s of sources) {
    const title = (s.ds.title as Json[]).map(r => r.plain_text).join('') || '未命名集合'
    const defs: PropertyDef[] = []
    const mapping = new Map<string, PropertyDef>()
    const skippedDual = new Set<string>()
    for (const [name, p] of Object.entries<Json>(s.ds.properties)) {
      if (p.type === 'title' || skippedDual.has(name)) continue
      const id = 'p_' + short(s.id + p.id)
      let def: PropertyDef | null = null
      switch (p.type) {
        case 'rich_text': case 'email': case 'phone_number': def = { id, name, type: 'text' }; break
        case 'number': def = { id, name, type: 'number' }; break
        case 'checkbox': def = { id, name, type: 'checkbox' }; break
        case 'url': def = { id, name, type: 'url' }; break
        case 'date': def = { id, name, type: 'date' }; break
        case 'select': case 'status': def = { id, name, type: 'select', options: optionList(p[p.type].options) }; break
        case 'multi_select': def = { id, name, type: 'multi_select', options: optionList(p.multi_select.options) }; break
        case 'files': def = { id, name, type: 'files' }; break
        case 'relation': {
          const target = colByDs.get(norm(p.relation.data_source_id))
          if (target) {
            def = { id, name, type: 'relation', target, multiple: p.relation.limit !== 1 }
            // Only the owning side is stored; the synced side is derived as "referenced by".
            if (p.relation.dual_property) skippedDual.add(p.relation.dual_property.synced_property_name)
          }
          break
        }
      }
      if (def) { defs.push(def); mapping.set(name, def) }
    }
    const view: ViewDef = { id: ulid(), name: '全部', type: 'table', filters: [], sorts: [], columns: defs.slice(0, 8).map(d => d.id) }
    const colPage: PageOut = { id: s.colId, parentId: root, kind: 'collection', title, main: '', schema: { properties: defs }, views: [view] }
    pages.push(colPage)
    console.log(`collection ${title}: ${defs.length} props, ${rowsByDs.get(s.id)!.length} rows`)

    for (const r of rowsByDs.get(s.id)!) {
      const props: Props = {}
      let rowTitle = '未命名'
      for (const [name, v] of Object.entries<Json>(r.properties)) {
        if (v.type === 'title') { rowTitle = (v.title as Json[]).map(x => x.plain_text).join('') || '未命名'; continue }
        const def = mapping.get(name)
        if (!def) continue
        switch (def.type) {
          case 'text': {
            const txt = v.type === 'rich_text' ? (v.rich_text as Json[]).map(x => x.plain_text).join('') : (v[v.type] ?? '')
            if (txt) props[def.id] = txt
            break
          }
          case 'number': if (v.number !== null) props[def.id] = v.number; break
          case 'checkbox': props[def.id] = !!v.checkbox; break
          case 'url': if (v.url) props[def.id] = v.url; break
          case 'date': if (v.date) props[def.id] = { start: v.date.start, ...(v.date.end ? { end: v.date.end } : {}) }; break
          case 'select': { const o = v[v.type]; if (o) props[def.id] = 'o_' + short(o.name); break }
          case 'multi_select': if (v.multi_select.length) props[def.id] = v.multi_select.map((o: Json) => 'o_' + short(o.name)); break
          case 'relation': {
            const ids = (v.relation as Json[]).map(x => idMap.get(norm(x.id))).filter((x): x is string => !!x)
            if (ids.length) props[def.id] = ids
            break
          }
        }
      }
      const id = ourId(r.id)
      const entry: PageOut = { id, parentId: s.colId, kind: 'page', title: rowTitle, main: '', props: { ...props, [SYS.title]: rowTitle }, createdAt: Date.parse(r.created_time) }
      pages.push(entry)
      entry.main = await blocksToMd(children(r.id), 0, id)
      process.stdout.write('.')
    }
    process.stdout.write('\n')
  }
  writeFileSync(out, JSON.stringify({ reset: true, pages, files }))
  console.log(`wrote ${pages.length} pages, ${files.length} files to ${out}`)
}

main().catch(e => { console.error(e); process.exit(1) })
