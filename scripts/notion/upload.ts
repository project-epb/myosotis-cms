// Usage: MYO_CMS_EMAIL=… MYO_CMS_PASSWORD=… bunx tsx scripts/notion/upload.ts <baseUrl> <workspace id> <bundle.json> [--parent=<page id>] [--reset]
//
// Last stage of a Notion migration: push a bundle (from convert.ts or convert-html.ts) into one workspace of a
// Myosotis instance (its id is in the admin URL bar's API calls, or GET /api/workspaces). Files go up first, then
// pages in parent-first batches, then every imported page is materialized once all of them exist.
//
// By default this uses the import API the admin's "Import from Notion" uses: the export's roots go under
// --parent (or the workspace's top level), and pages that exist already are updated in place.
// --reset instead wipes all pages, in every workspace, and recreates the bundle through the dev endpoint, keeping
// access and publishing props from the bundle; the instance needs DEV_IMPORT=1 for it.
import { readFileSync } from 'node:fs'
import { alignBundle } from '../../src/shared/notion/align'

const args = process.argv.slice(2)
const [base, workspace, bundlePath] = args.filter(a => !a.startsWith('--'))
const reset = args.includes('--reset')
const parentId = args.find(a => a.startsWith('--parent='))?.slice('--parent='.length) ?? null
const email = process.env.MYO_CMS_EMAIL, password = process.env.MYO_CMS_PASSWORD
if (!base || !workspace || !bundlePath || !email || !password) {
  console.error('usage: MYO_CMS_EMAIL=… MYO_CMS_PASSWORD=… upload.ts <baseUrl> <workspace id> <bundle.json> [--parent=<page id>] [--reset]')
  process.exit(1)
}
const bundle = JSON.parse(readFileSync(bundlePath, 'utf8')) as { pages: Parameters<typeof alignBundle>[0], files: { key: string, path: string, name: string, mime: string }[] }

let cookie = ''
async function call(path: string, init: RequestInit = {}): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(base + path, { ...init, headers: { origin: base, cookie, ...(init.headers ?? {}) } })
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

await call('/api/auth/sign-in/email', json({ email, password }))
console.log('signed in')

const ids = bundle.pages.map(p => p.id)
if (!reset) {
  const { existing, collections } = await call(`${ws}/import/check`, json({ ids }))
  console.log(`${existing.length} of ${ids.length} pages exist and will be updated`)
  bundle.pages = alignBundle(bundle.pages, collections)
}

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
  if (reset) await call(`${ws}/dev/import`, json({ reset: i === 0, pages, files: [], fileIds }))
  else await call(`${ws}/import`, json({ parentId, pages, fileIds }))
  console.log(`pages ${Math.min(i + BATCH, bundle.pages.length)}/${bundle.pages.length}`)
}
if (reset) {
  for (let offset = 0; ; offset += BATCH) {
    const { done } = await call('/api/rematerialize', json({ offset, limit: BATCH }))
    if (done < BATCH) break
  }
} else {
  for (let i = 0; i < ids.length; i += BATCH) await call(`${ws}/import/finish`, json({ ids: ids.slice(i, i + BATCH) }))
}
console.log('materialized; done')
