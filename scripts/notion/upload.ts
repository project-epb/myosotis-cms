// Usage: MYO_CMS_EMAIL=… MYO_CMS_PASSWORD=… bunx tsx scripts/notion/upload.ts <baseUrl> <workspace id> <bundle.json> [--parent=<page id>] [--sync]
//    or: MYO_CMS_TOKEN=… (a full API token of that workspace, not connected to a page) instead of email and password
//
// Last stage of a Notion migration: push a bundle (from convert.ts or convert-html.ts) into one workspace of a
// Myosotis instance (its id is in the admin URL bar's API calls, or GET /api/workspaces), through the import API
// the admin's import tab uses. Files go up first, then pages in parent-first batches, then every imported page is
// materialized once all of them exist. The bundle's roots go under --parent, or the workspace's top level.
//
// By default every page gets a new id, so the import never touches existing pages. --sync keeps the Notion-derived
// ids: pages imported before get a new revision in place (the count is printed before anything is written).
import { readFileSync } from 'node:fs'
import { alignBundle } from '../../src/shared/notion/align'
import { freshIds } from '../../src/shared/notion/fresh'

const args = process.argv.slice(2)
const [base, workspace, bundlePath] = args.filter(a => !a.startsWith('--'))
const sync = args.includes('--sync')
const parentId = args.find(a => a.startsWith('--parent='))?.slice('--parent='.length) ?? null
const email = process.env.MYO_CMS_EMAIL, password = process.env.MYO_CMS_PASSWORD, token = process.env.MYO_CMS_TOKEN
if (!base || !workspace || !bundlePath || !(token || (email && password))) {
  console.error('usage: MYO_CMS_TOKEN=… | MYO_CMS_EMAIL=… MYO_CMS_PASSWORD=… upload.ts <baseUrl> <workspace id> <bundle.json> [--parent=<page id>] [--sync]')
  process.exit(1)
}
const bundle = JSON.parse(readFileSync(bundlePath, 'utf8')) as { pages: Parameters<typeof alignBundle>[0], files: { key: string, path: string, name: string, mime: string }[] }

let cookie = ''
async function call(path: string, init: RequestInit = {}): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(base + path, { ...init, headers: { origin: base, ...(token ? { authorization: `Bearer ${token}` } : { cookie }), ...(init.headers ?? {}) } })
    const set = res.headers.getSetCookie?.() ?? []
    if (set.length) cookie = set.map(c => c.split(';')[0]).join('; ')
    if (res.ok) return res.json()
    const text = await res.text()
    if (res.status >= 500 && attempt < 3) { console.warn(`${path} ${res.status}, retrying`); await new Promise(r => setTimeout(r, 2000 * (attempt + 1))); continue }
    throw new Error(`${path} ${res.status}: ${text.slice(0, 300)}`)
  }
}
const json = (body: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const ws = `/api/workspaces/${workspace}`

if (!token) {
  await call('/api/auth/sign-in/email', json({ email, password }))
  console.log('signed in')
}

if (sync) {
  const { existing, collections } = await call(`${ws}/import/check`, json({ ids: bundle.pages.map(p => p.id) }))
  console.log(`${existing.length} of ${bundle.pages.length} pages exist and will be updated`)
  bundle.pages = alignBundle(bundle.pages, collections)
} else {
  bundle.pages = freshIds(bundle.pages)
}
const ids = bundle.pages.map(p => p.id)

const fileIds: Record<string, string> = {}
let next = 0
async function uploader() {
  while (next < bundle.files.length) {
    const f = bundle.files[next++]
    const form = new FormData()
    form.append('file', new Blob([readFileSync(f.path)], { type: f.mime }), f.name)
    const row = await call(`${ws}/files`, { method: 'POST', body: form })
    fileIds[f.key] = row.id
    const n = Object.keys(fileIds).length
    if (n % 20 === 0 || n === bundle.files.length) console.log(`files ${n}/${bundle.files.length}`)
  }
}
await Promise.all([uploader(), uploader(), uploader(), uploader()])

const BATCH = 25
for (let i = 0; i < bundle.pages.length; i += BATCH) {
  const pages = bundle.pages.slice(i, i + BATCH)
  await call(`${ws}/import`, json({ parentId, pages, fileIds, update: sync }))
  console.log(`pages ${Math.min(i + BATCH, bundle.pages.length)}/${bundle.pages.length}`)
}
for (let i = 0; i < ids.length; i += BATCH) await call(`${ws}/import/finish`, json({ ids: ids.slice(i, i + BATCH) }))
console.log('materialized; done')
