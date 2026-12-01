// Usage: MYO_CMS_EMAIL=… MYO_CMS_PASSWORD=… bunx tsx scripts/notion/upload.ts <baseUrl> <workspace id> <bundle.json> [--reset]
//
// Stage 3 of the Notion migration: push a bundle from convert.ts into a Myosotis instance through its
// HTTP API, into one workspace (its id is in the admin URL bar's API calls, or GET /api/workspaces). The
// instance needs DEV_IMPORT=1 while this runs. Files go up one by one, pages in parent-first batches, then
// every page is rematerialized once all of them exist. --reset wipes all pages first, in every workspace.
import { readFileSync } from 'node:fs'

const [base, workspace, bundlePath, flag] = process.argv.slice(2)
const email = process.env.MYO_CMS_EMAIL, password = process.env.MYO_CMS_PASSWORD
if (!base || !workspace || !bundlePath || !email || !password) {
  console.error('usage: MYO_CMS_EMAIL=… MYO_CMS_PASSWORD=… upload.ts <baseUrl> <workspace id> <bundle.json> [--reset]')
  process.exit(1)
}
const bundle = JSON.parse(readFileSync(bundlePath, 'utf8')) as { pages: { id: string }[], files: { key: string, path: string, name: string, mime: string }[] }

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

await call('/api/auth/sign-in/email', json({ email, password }))
console.log('signed in')

const fileIds: Record<string, string> = {}
let next = 0
async function uploader() {
  while (next < bundle.files.length) {
    const f = bundle.files[next++]
    const form = new FormData()
    form.append('file', new Blob([readFileSync(f.path)], { type: f.mime }), f.name)
    const row = await call(`/api/workspaces/${workspace}/files`, { method: 'POST', body: form })
    fileIds[f.key] = row.id
    const n = Object.keys(fileIds).length
    if (n % 20 === 0 || n === bundle.files.length) console.log(`files ${n}/${bundle.files.length}`)
  }
}
await Promise.all([uploader(), uploader(), uploader(), uploader()])

const BATCH = 25
for (let i = 0; i < bundle.pages.length; i += BATCH) {
  await call(`/api/workspaces/${workspace}/dev/import`, json({ reset: flag === '--reset' && i === 0, pages: bundle.pages.slice(i, i + BATCH), files: [], fileIds }))
  console.log(`pages ${Math.min(i + BATCH, bundle.pages.length)}/${bundle.pages.length}`)
}
for (let offset = 0; ; offset += BATCH) {
  const { done } = await call('/api/rematerialize', json({ offset, limit: BATCH }))
  if (done < BATCH) break
}
console.log('rematerialized; done')
