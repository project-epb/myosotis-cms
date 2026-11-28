// Usage: NODE_USE_ENV_PROXY=1 bunx tsx scripts/notion/crawl.ts <cacheDir> <rootPageId>...
//
// Stage 1 of the Notion migration: walk published pages through Notion's internal API (notion-client,
// the same recordMap epb-universe renders) and cache every page's recordMap plus its attachments.
// Nothing is converted here, so conversion can be rerun offline as often as needed.
//
// - Only published pages are readable without credentials; anything else is recorded as unreachable.
// - Notion's Cloudflare front rejects Node's default user-agent with 403, hence the browser UA.
// - Signed attachment URLs expire within hours, so files are downloaded right after each page is fetched.
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { NotionAPI } from 'notion-client'

type Json = any
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Safari/537.36'
const api = new NotionAPI({ ofetchOptions: { headers: { 'user-agent': UA }, timeout: 60_000 } })

const [cacheDir, ...roots] = process.argv.slice(2)
if (!cacheDir || !roots.length) {
  console.error('usage: crawl.ts <cacheDir> <rootPageId>...')
  process.exit(1)
}
const pagesDir = join(cacheDir, 'pages')
const filesDir = join(cacheDir, 'files')
mkdirSync(pagesDir, { recursive: true })
mkdirSync(filesDir, { recursive: true })

export const unwrap = (w: Json) => w?.value?.value ?? w?.value
const dashed = (id: string) => {
  const h = id.replace(/-/g, '')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

async function retry<T>(what: string, fn: () => Promise<T>): Promise<T> {
  let last: unknown
  for (let i = 0; i < 6; i++) {
    try { return await fn() } catch (e) {
      last = e
      const status = (e as Json)?.status ?? (e as Json)?.response?.status
      if (status === 403 || status === 404 || status === 400) throw e
      // 429: honour Retry-After, else back off hard; Notion's window is long.
      const after = Number((e as Json)?.response?.headers?.get?.('retry-after'))
      const wait = status === 429 ? (after > 0 ? after * 1000 : 15_000 * 2 ** Math.min(i, 2)) : 1000 * 2 ** i
      if (status === 429) console.log(`429 on ${what}, waiting ${wait / 1000}s`)
      await new Promise(r => setTimeout(r, wait))
    }
  }
  console.warn(`giving up on ${what}:`, String(last).slice(0, 200))
  throw last
}

/** Content block ids of a page, stopping at nested pages (they are crawled on their own). */
function contentIds(rm: Json, pageId: string): string[] {
  const out: string[] = []
  const walk = (id: string) => {
    const b = unwrap(rm.block[id])
    if (!b) return
    out.push(id)
    if (id !== pageId && (b.type === 'page' || b.type === 'collection_view_page')) return
    for (const c of b.content ?? []) walk(c)
  }
  walk(pageId)
  return out
}

function discover(rm: Json, pageId: string) {
  const pages = new Set<string>()
  const refs = new Set<string>()
  for (const id of contentIds(rm, pageId)) {
    const b = unwrap(rm.block[id])
    if (id !== pageId && (b.type === 'page' || b.type === 'collection_view_page') && b.parent_id && b.alive !== false) pages.add(id)
    if (b.format?.alias_pointer?.id) refs.add(b.format.alias_pointer.id)
    for (const val of Object.values<Json>(b.properties ?? {})) {
      if (!Array.isArray(val)) continue
      for (const seg of val) for (const d of seg?.[1] ?? []) if (d?.[0] === 'p' && typeof d[1] === 'string') refs.add(d[1])
    }
  }
  // Collection rows: every view's query result of every collection on this page.
  for (const views of Object.values<Json>(rm.collection_query ?? {})) {
    for (const res of Object.values<Json>(views)) {
      const ids = res?.collection_group_results?.blockIds ?? res?.blockIds ?? []
      for (const id of ids) pages.add(id)
    }
  }
  return { pages, refs }
}

const NOTION_HOSTED = /attachment:|secure\.notion-static|prod-files-secure/
/**
 * Attachments of one page: file-like blocks, the page cover and icon, and files in row properties.
 * Every one is signed here (getPage only signs some block types, and cached signatures expire), then
 * downloaded once; reruns skip files already on disk.
 */
async function downloadFiles(rm: Json, pageId: string) {
  const want: { key: string, url: string, record: string, name: string }[] = []
  for (const id of contentIds(rm, pageId)) {
    const b = unwrap(rm.block[id])
    const src: string = b?.properties?.source?.[0]?.[0] ?? ''
    if (src && NOTION_HOSTED.test(src) && b.type !== 'bookmark') want.push({ key: id, url: src, record: id, name: (b.properties?.title?.[0]?.[0] as string) || src.split('?')[0].split('/').pop() || 'file' })
  }
  const page = unwrap(rm.block[pageId])
  const cover: string = page?.format?.page_cover ?? ''
  if (NOTION_HOSTED.test(cover)) want.push({ key: pageId, url: cover, record: pageId, name: cover.split('?')[0].split('/').pop() || 'cover' })
  const icon: string = page?.format?.page_icon ?? ''
  if (NOTION_HOSTED.test(icon)) want.push({ key: `${pageId}.icon`, url: icon, record: pageId, name: icon.split('?')[0].split('/').pop() || 'icon' })
  for (const [propId, val] of Object.entries<Json>(page?.properties ?? {})) {
    if (!Array.isArray(val)) continue
    val.forEach((seg: Json, i: number) => {
      for (const d of seg?.[1] ?? []) {
        if (d?.[0] === 'a' && typeof d[1] === 'string' && NOTION_HOSTED.test(d[1])) want.push({ key: `${pageId}.${encodeURIComponent(propId)}.${i}`, url: d[1], record: pageId, name: String(seg[0]) })
      }
    })
  }
  const todo = want.filter(w => !existsSync(join(filesDir, w.key) + '.json'))
  let got = 0
  for (let i = 0; i < todo.length; i += 20) {
    const batch = todo.slice(i, i + 20)
    let signed: string[] = []
    try {
      signed = (await retry('sign', () => api.getSignedFileUrls(batch.map(w => ({ permissionRecord: { table: 'block', id: w.record }, url: w.url }))))).signedUrls
    } catch (e) { console.warn('sign failed for', pageId, String(e).slice(0, 120)); continue }
    for (const [j, w] of batch.entries()) {
      if (!signed[j]) { console.warn('no signature for', w.key); continue }
      const path = join(filesDir, w.key)
      try {
        const res = await retry(`file ${w.key}`, async () => {
          const r = await fetch(signed[j], { headers: { 'user-agent': UA } })
          if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status })
          return r
        })
        writeFileSync(path, Buffer.from(await res.arrayBuffer()))
        // Notion attachment references look like attachment:<uuid>:<file name>.
    const name = decodeURIComponent(w.name).replace(/^attachment:[0-9a-f-]+:/i, '')
    writeFileSync(path + '.json', JSON.stringify({ name, mime: res.headers.get('content-type') ?? 'application/octet-stream' }))
        got++
      } catch (e) { console.warn('download failed', w.key, String(e).slice(0, 120)) }
    }
  }
  return got
}

const seen = new Set<string>()
const queue: string[] = []
const unreachable: Record<string, string> = {}
const allRefs = new Set<string>()
const enqueue = (id: string) => { const d = dashed(id); if (!seen.has(d)) { seen.add(d); queue.push(d) } }
roots.forEach(enqueue)

let done = 0, files = 0
async function worker() {
  while (queue.length) {
    const id = queue.shift()!
    const path = join(pagesDir, `${id}.json`)
    let rm: Json
    if (existsSync(path)) {
      rm = JSON.parse(readFileSync(path, 'utf8'))
      files += await downloadFiles(rm, id)
    } else {
      try {
        rm = await retry(`page ${id}`, () => api.getPage(id, { collectionReducerLimit: 10_000, concurrency: 1 }))
      } catch (e) {
        unreachable[id] = String((e as Json)?.status ?? e).slice(0, 120)
        continue
      }
      if (!unwrap(rm.block[id])) { unreachable[id] = 'missing from recordMap'; continue }
      files += await downloadFiles(rm, id)
      writeFileSync(path, JSON.stringify(rm))
    }
    const { pages, refs } = discover(rm, id)
    pages.forEach(enqueue)
    refs.forEach(r => allRefs.add(dashed(r)))
    if (++done % 10 === 0) console.log(`pages ${done}, queued ${queue.length}, files ${files}, unreachable ${Object.keys(unreachable).length}`)
  }
}
// getPage fans out internally (collections, signing); two workers stay under Notion's rate limit.
await Promise.all([worker(), worker()])
// A worker can drain the queue while another is still discovering; run until nothing new appears.
while (queue.length) await Promise.all([worker(), worker()])

// Titles for referenced pages outside the crawl, so links to them can be written as external links.
const outside = [...allRefs].filter(r => !seen.has(r) || unreachable[r])
const external: Record<string, { title: string | null }> = {}
for (let i = 0; i < outside.length; i += 50) {
  const batch = outside.slice(i, i + 50)
  try {
    const res = await retry('getBlocks', () => api.getBlocks(batch))
    for (const id of batch) {
      const b = unwrap(res.recordMap.block?.[id])
      external[id] = { title: b?.properties?.title?.map((s: Json) => s[0]).join('') ?? null }
    }
  } catch { for (const id of batch) external[id] = { title: null } }
}
// Custom emoji (`ce` decorations) live in their own table; fetch name + image for each one used.
const emojiIds = new Set<string>()
for (const id of seen) {
  const path = join(pagesDir, `${id}.json`)
  if (!existsSync(path)) continue
  const rm = JSON.parse(readFileSync(path, 'utf8'))
  for (const w of Object.values<Json>(rm.block ?? {})) {
    // Page and callout icons can be custom emoji too: notion://custom_emoji/<space>/<id>
    const icon: string = unwrap(w)?.format?.page_icon ?? ''
    const m = /^notion:\/\/custom_emoji\/([0-9a-f-]+)\/([0-9a-f-]+)$/.exec(icon)
    if (m) emojiIds.add(`${m[2]}|${m[1]}`)
    for (const val of Object.values<Json>(unwrap(w)?.properties ?? {})) {
      if (!Array.isArray(val)) continue
      for (const seg of val) for (const d of seg?.[1] ?? []) if (d?.[0] === 'ce' && typeof d[1] === 'string') emojiIds.add(`${d[1]}|${d[2] ?? ''}`)
    }
  }
}
const emoji: Record<string, { name: string, url: string }> = {}
const list = [...emojiIds]
for (let i = 0; i < list.length; i += 50) {
  const requests = list.slice(i, i + 50).map(k => { const [id, spaceId] = k.split('|'); return { pointer: { table: 'custom_emoji', id, spaceId }, version: -1 } })
  try {
    const res: Json = await retry('custom_emoji', async () => {
      const r = await fetch('https://www.notion.so/api/v3/syncRecordValues', { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': UA }, body: JSON.stringify({ requests }) })
      if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status })
      return r.json()
    })
    for (const [id, w] of Object.entries<Json>(res.recordMap?.custom_emoji ?? {})) {
      const v = unwrap(w)
      if (!v?.url) continue
      emoji[id] = { name: v.name, url: v.url }
      const path = join(filesDir, `emoji.${id}`)
      if (existsSync(path + '.json')) continue
      const r = await fetch(v.url, { headers: { 'user-agent': UA } })
      if (!r.ok) { console.warn('emoji download failed', id, r.status); continue }
      writeFileSync(path, Buffer.from(await r.arrayBuffer()))
      const mime = r.headers.get('content-type') ?? 'image/png'
      writeFileSync(path + '.json', JSON.stringify({ name: `${v.name}.${mime.split('/')[1].split('+')[0]}`, mime }))
    }
  } catch (e) { console.warn('custom emoji fetch failed', String(e).slice(0, 120)) }
}
writeFileSync(join(cacheDir, 'emoji.json'), JSON.stringify(emoji, null, 1))

writeFileSync(join(cacheDir, 'crawl.json'), JSON.stringify({ roots: roots.map(dashed), pages: [...seen].filter(s => !unreachable[s]), unreachable, external }, null, 1))
console.log(`done: ${done} pages, ${files} files, ${Object.keys(unreachable).length} unreachable, ${outside.length} outside refs`)
