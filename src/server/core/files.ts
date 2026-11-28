import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import { ulid } from 'ulid'
import { chunk, type DB } from '../db'
import * as t from '../db/schema'
import { HttpError } from './pages'

const MAX_SIZE = 50 * 1024 * 1024

export async function uploadFile(db: DB, bucket: R2Bucket, data: ArrayBuffer, name: string, mime: string) {
  if (data.byteLength > MAX_SIZE) throw new HttpError(413, '文件超过 50 MB')
  const digest = await crypto.subtle.digest('SHA-256', data)
  const sha256 = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')
  const [existing] = await db.select().from(t.file).where(eq(t.file.sha256, sha256))
  if (existing) return existing
  const id = ulid()
  const r2Key = `files/${id}`
  await bucket.put(r2Key, data, { httpMetadata: { contentType: mime || 'application/octet-stream' } })
  // A fresh upload is referenced by nothing until the page that uses it saves; it is not an orphan yet.
  const row = { id, r2Key, sha256, size: data.byteLength, mime: mime || 'application/octet-stream', name, createdAt: Date.now(), orphanSince: null }
  await db.insert(t.file).values(row)
  return row
}

// Types a browser may show in place; everything else downloads.
const INLINE_MIME = /^(image|video|audio)\//

export async function serveFile(db: DB, bucket: R2Bucket, id: string): Promise<Response> {
  const [row] = await db.select().from(t.file).where(eq(t.file.id, id))
  if (!row) return new Response('Not found', { status: 404 })
  const obj = await bucket.get(row.r2Key)
  if (!obj) return new Response('Not found', { status: 404 })
  const inline = INLINE_MIME.test(row.mime)
  return new Response(obj.body, {
    headers: {
      'content-type': row.mime,
      'cache-control': 'public, max-age=31536000, immutable',
      'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.name)}`,
      // Files are served from the admin origin. An uploaded SVG or HTML opened directly would otherwise
      // run script with the admin session; sandbox gives the document an opaque origin, no scripts.
      'content-security-policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; media-src 'self'; sandbox",
      'x-content-type-options': 'nosniff',
    },
  })
}

const GRACE_MS = 60 * 60 * 1000

/**
 * Garbage pass, run by cron or on demand:
 * 1. content rows no slot points at (left behind by the coalescing window) are deleted, with their file refs;
 * 2. files no remaining content mentions are marked orphan. Orphans are only listed, never deleted here.
 */
export async function sweep(db: DB) {
  const cutoff = Date.now() - GRACE_MS
  const dead = await db.select({ sha1: t.content.sha1 }).from(t.content)
    .where(and(sql`${t.content.createdAt} < ${cutoff}`, sql`not exists (select 1 from ${t.slot} where ${t.slot.contentSha1} = ${t.content.sha1})`))
  for (const c of chunk(dead.map(d => d.sha1), 1)) {
    await db.batch([
      db.delete(t.fileRef).where(inArray(t.fileRef.contentSha1, c)),
      db.delete(t.content).where(inArray(t.content.sha1, c)),
    ])
  }
  const now = Date.now()
  await db.update(t.file).set({ orphanSince: now }).where(and(
    isNull(t.file.orphanSince), sql`${t.file.createdAt} < ${cutoff}`,
    sql`not exists (select 1 from ${t.fileRef} where ${t.fileRef.fileId} = ${t.file.id})`,
  ))
  await db.update(t.file).set({ orphanSince: null }).where(and(
    isNotNull(t.file.orphanSince), sql`exists (select 1 from ${t.fileRef} where ${t.fileRef.fileId} = ${t.file.id})`,
  ))
  return { contentDeleted: dead.length }
}

export async function listOrphans(db: DB) {
  return db.select().from(t.file).where(isNotNull(t.file.orphanSince)).orderBy(t.file.orphanSince)
}

export async function deleteOrphans(db: DB, bucket: R2Bucket, ids: string[]) {
  const deleted: string[] = []
  for (const id of ids) {
    // Re-check at delete time: a page may have started using the file since it was listed.
    const [row] = await db.select().from(t.file).where(and(eq(t.file.id, id), isNotNull(t.file.orphanSince),
      sql`not exists (select 1 from ${t.fileRef} where ${t.fileRef.fileId} = ${t.file.id})`))
    if (!row) continue
    await bucket.delete(row.r2Key)
    await db.delete(t.file).where(eq(t.file.id, id))
    deleted.push(id)
  }
  return deleted
}
