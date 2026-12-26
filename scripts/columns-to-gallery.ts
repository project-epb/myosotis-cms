// Usage: MYO_CMS_TOKEN=… bunx tsx scripts/columns-to-gallery.ts <baseUrl> [--page=<page id>] [--workspace=<id or alias>] [--write]
//
// One-off: turns `::::columns` that only place pictures side by side into `:::gallery`, left to right, then down.
// Columns with any text, a class of their own, or written in a list or quote are left alone
// (src/shared/columns-to-gallery.ts).
//
// Goes through every page the token reaches, or --page and everything under it, or one --workspace. By default it only
// lists what would change; --write saves (needs an edit token). Private pages are only reached by a full token, or one
// connected to a page. Each page is an ordinary save, seen and restored in its history. A page changed by someone
// between being read and written is skipped and listed: run the script again.
import { columnsToGallery } from '../src/shared/columns-to-gallery'

const args = process.argv.slice(2)
const option = (name: string) => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const token = process.env.MYO_CMS_TOKEN
const base = args.find(a => !a.startsWith('--'))?.replace(/\/$/, '')
const root = option('page'), workspace = option('workspace'), write = args.includes('--write')
const unknown = args.filter(a => a.startsWith('--') && !/^--(?:page=.|workspace=.|write$)/.test(a))
if (!base || !token || unknown.length || (root && workspace)) {
  if (unknown.length) console.error(`unknown option: ${unknown.join(' ')}`)
  console.error('usage: MYO_CMS_TOKEN=… columns-to-gallery.ts <baseUrl> [--page=<page id> | --workspace=<id or alias>] [--write]')
  process.exit(1)
}

/** Reads and pages written at once. */
const WIDTH = 4, UPDATE_MAX = 40
interface Child { id: string, title: string, kind: string, children: number }
interface Found { id: string, title: string, base: Record<string, string>, markdown: string, galleries: number[] }

async function call<T>(op: string, body: unknown): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${base}/api/v1/${op}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
    const text = await res.text()
    if (res.ok) return JSON.parse(text) as T
    // Every item of a list failed: each still says why.
    if (res.status < 500 && text.startsWith('{') && Array.isArray(JSON.parse(text).results)) return JSON.parse(text) as T
    if ((res.status >= 500 || res.status === 429) && attempt < 3) { await new Promise(r => setTimeout(r, 2000 * (attempt + 1))); continue }
    throw new Error(`${op} ${res.status}: ${text.slice(0, 300)}`)
  }
}

async function children(where: { page_id?: string, workspace?: string }): Promise<Child[]> {
  const out: Child[] = []
  for (;;) {
    const { total, children } = await call<{ total: number, children: Child[] }>('list_children', { ...where, limit: 500, offset: out.length })
    out.push(...children)
    if (!children.length || out.length >= total) return out
  }
}

// ---- find ----

const queue: { id: string, children: number }[] = []
if (root) queue.push({ id: root, children: 1 })
else {
  const spaces = workspace ? [workspace] : (await call<{ workspaces: { id: string }[] }>('list_workspaces', {})).workspaces.map(w => w.id)
  for (const w of spaces) queue.push(...await children({ workspace: w }))
}

const found: Found[] = [], unread: string[] = []
let read = 0, busy = 0
await new Promise<void>(resolve => {
  const next = () => {
    if (!queue.length && !busy) return resolve()
    while (busy < WIDTH && queue.length) {
      const page = queue.shift()!
      busy++
      visit(page).then(() => { busy--; next() })
    }
  }
  next()
})

async function visit(page: { id: string, children: number }) {
  try {
    const p = await call<{ title: string, content_model: string, markdown?: string, base: Record<string, string> }>('read_page', { page_id: page.id })
    read++
    if (page.children) queue.push(...await children({ page_id: page.id }))
    if (p.content_model !== 'markdown' || !p.markdown?.includes(':::')) return
    const { md, galleries } = columnsToGallery(p.markdown)
    if (galleries.length) found.push({ id: page.id, title: p.title, base: p.base, markdown: md, galleries })
  } catch (e) { unread.push(`${page.id}  ${(e as Error).message}`) }
}

const sum = (n: number[]) => n.reduce((a, b) => a + b, 0)
const galleriesOf = (n: number) => `${n} ${n === 1 ? 'gallery' : 'galleries'}`
found.sort((a, b) => b.galleries.length - a.galleries.length)
for (const f of found) console.log(`${f.id}  ${f.title || '(untitled)'}: ${galleriesOf(f.galleries.length)} (${f.galleries.join(' + ')} pictures)`)
console.log(`\n${read} pages read; ${found.length} with columns to turn into ${galleriesOf(sum(found.map(f => f.galleries.length)))}, ${sum(found.flatMap(f => f.galleries))} pictures.`)
if (unread.length) { console.log(`\nCould not be read:\n${unread.join('\n')}`); process.exitCode = 1 }

// ---- write ----

if (!write) {
  if (found.length) console.log('Nothing was written. Add --write to save.')
} else {
  const failed: string[] = []
  for (let i = 0; i < found.length; i += UPDATE_MAX) {
    const pages = found.slice(i, i + UPDATE_MAX)
    const { results } = await call<{ results: { ok: boolean, error?: string }[] }>('update_pages', { pages: pages.map(({ id, base, markdown }) => ({ page_id: id, base, markdown })) })
    results.forEach((r, n) => { if (!r.ok) failed.push(`${pages[n].id}  ${pages[n].title}: ${r.error}`) })
  }
  console.log(`${found.length - failed.length} pages saved.`)
  if (failed.length) { console.log(`\nSkipped:\n${failed.join('\n')}`); process.exitCode = 1 }
}
