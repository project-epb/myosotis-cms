import { signTicket, verifyTicket } from './ticket'
import { eq } from 'drizzle-orm'
import type { DB } from '../db'
import * as t from '../db/schema'
import { HttpError } from './pages'
import { MAX_SIZE, uploadFile } from './files'

// Files that arrive without a browser form: fetched from a URL (http(s) or data:) or PUT to a signed
// upload link. Workers have no private network to reach, so fetching arbitrary URLs is not an SSRF risk;
// stored content is served with the sandbox CSP of /files/, like any upload.

const MIME_EXT: Record<string, string> = { 'image/svg+xml': 'svg', 'image/jpeg': 'jpg' }
const extOf = (mime: string) => MIME_EXT[mime] ?? (mime.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'bin')

const tooLarge = (max: number) => new HttpError(413, `文件超过 ${Math.floor(max / 1024 / 1024)} MB`)

function parseDataUrl(url: string, max: number) {
  const m = /^data:([^;,]*)((?:;[^;,]*)*),(.*)$/s.exec(url)
  if (!m) throw new HttpError(400, 'Malformed data: URL')
  const mime = m[1] || 'text/plain'
  let bytes: Uint8Array
  if (m[2].split(';').includes('base64')) {
    const bin = atob(m[3].replace(/\s+/g, ''))
    bytes = Uint8Array.from(bin, ch => ch.charCodeAt(0))
  } else {
    bytes = new TextEncoder().encode(decodeURIComponent(m[3]))
  }
  if (bytes.byteLength > max) throw tooLarge(max)
  return { data: bytes.buffer as ArrayBuffer, mime, name: `pasted.${extOf(mime)}` }
}

async function download(url: URL, max: number) {
  // A stalled remote must not hold the request open; 30 s covers 50 MB on any reasonable host.
  const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'myo-cms (file import)' }, signal: AbortSignal.timeout(30_000) })
    .catch(e => { throw new HttpError(502, `Fetching the URL failed: ${e instanceof Error && e.name === 'TimeoutError' ? 'timed out' : String(e)}`) })
  if (!res.ok || !res.body) throw new HttpError(502, `Fetching the URL failed: HTTP ${res.status}`)
  // The declared length is checked first and the actual bytes counted while reading: the header may lie.
  if (Number(res.headers.get('content-length')) > max) { await res.body.cancel(); throw tooLarge(max) }
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) { await reader.cancel(); throw tooLarge(max) }
    chunks.push(value)
  }
  const data = new Uint8Array(size)
  let at = 0
  for (const c of chunks) { data.set(c, at); at += c.byteLength }
  const mime = res.headers.get('content-type')?.split(';')[0].trim().toLowerCase() || 'application/octet-stream'
  const last = decodeURIComponent(new URL(res.url || url).pathname.split('/').pop() ?? '').replace(/[\\/]/g, '_').slice(0, 200)
  return { data: data.buffer, mime, name: last || `download.${extOf(mime)}` }
}

/** The file behind an http(s) or data: URL, held in memory. */
export async function fetchUrl(raw: string, max = MAX_SIZE): Promise<{ data: ArrayBuffer, mime: string, name: string }> {
  if (raw.startsWith('data:')) return parseDataUrl(raw, max)
  let url: URL
  try { url = new URL(raw) } catch { throw new HttpError(400, 'Not a URL') }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new HttpError(400, 'Only http(s) and data: URLs can be imported')
  return download(url, max)
}

/** Stores the file behind an http(s) or data: URL for a workspace; same dedup and size limit as an upload. */
export async function importUrl(db: DB, bucket: R2Bucket, workspaceId: string, raw: string) {
  const f = await fetchUrl(raw)
  return uploadFile(db, bucket, workspaceId, f.data, f.name, f.mime)
}

// ---- signed upload links ----
// A ticket (core/ticket.ts) pins name, mime, size, sha256, workspace and
// expiry, so a leaked link can only ever upload that one file, which dedup then folds into the same row.
// Nothing is stored.

export interface UploadTicket { name: string, mime: string, size: number, sha256: string, workspaceId: string, exp: number }
export const UPLOAD_TTL_MS = 10 * 60 * 1000

const PURPOSE = 'myosotis upload ticket v1'

export async function signUpload(secret: string, p: Omit<UploadTicket, 'exp'>) {
  const payload: UploadTicket = { ...p, sha256: p.sha256.toLowerCase(), exp: Date.now() + UPLOAD_TTL_MS }
  return { ticket: await signTicket(secret, PURPOSE, payload), exp: payload.exp }
}

async function verifyUpload(secret: string, ticket: string): Promise<UploadTicket> {
  const p = await verifyTicket<UploadTicket>(secret, PURPOSE, ticket)
  if (!p) throw new HttpError(403, 'Invalid upload link')
  if (Date.now() > p.exp) throw new HttpError(403, 'Upload link expired; ask for a new one')
  return p
}

/** PUT /api/uploads/<ticket>. Everything that can be checked without the body is checked before reading it. */
export async function receiveUpload(db: DB, bucket: R2Bucket, secret: string, ticket: string, req: Request) {
  const p = await verifyUpload(secret, ticket)
  const declared = req.headers.get('content-length')
  if (declared === null) throw new HttpError(411, 'Content-Length is required')
  if (Number(declared) !== p.size) throw new HttpError(400, `Expected ${p.size} bytes, got Content-Length ${declared}`)
  const data = await req.arrayBuffer()
  if (data.byteLength !== p.size) throw new HttpError(400, `Expected ${p.size} bytes, received ${data.byteLength}`)
  return uploadFile(db, bucket, p.workspaceId, data, p.name, p.mime, p.sha256)
}

export async function fileBySha(db: DB, sha256: string) {
  const [row] = await db.select().from(t.file).where(eq(t.file.sha256, sha256.toLowerCase()))
  return row ?? null
}
