import { and, desc, eq, inArray, isNotNull, isNull, sql, type SQL } from 'drizzle-orm'
import { ulid } from 'ulid'
import { chunk, type DB } from '../db'
import * as t from '../db/schema'
import { CURRENT_USE, HttpError, pictureChanged, reconsiderLead } from './pages'
import { imageSize } from './imagesize'
import { bumpEpoch, bumpEpochOfFile, bumpSharedEpoch } from '../cache'
import { stripExif } from '@/shared/strip-exif'
import { LARGE_PICTURE, THUMB_WIDTHS, isFace, thumbShrinks } from '@/shared/model'
import { keepPreviews, posterKey, posterType, previewKeys, replaceThumbs, thumbKey, type Poster, type Previews } from './previews'

export const MAX_SIZE = 50 * 1024 * 1024

/** Let a workspace see and use a stored file. */
export async function shareFile(db: DB, fileId: string, workspaceId: string) {
  await db.insert(t.fileWorkspace).values({ fileId, workspaceId }).onConflictDoNothing()
}

async function sha256Hex(data: BufferSource) {
  const digest = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/**
 * A file for a workspace, without capture info unless the workspace keeps it. `expectSha256`, when given, must match
 * the bytes as sent or nothing is stored; what is stored may differ from them. `sent` is spent afterwards. `previews` are
 * for a new file only: workspaces share a file, and one must not change what another sees.
 */
export async function uploadFile(db: DB, bucket: R2Bucket, workspaceId: string, sent: ArrayBuffer, name: string, mime: string, expectSha256?: string, previews?: Previews) {
  if (sent.byteLength > MAX_SIZE) throw new HttpError(413, '文件超过 50 MB')
  if (expectSha256 && await sha256Hex(sent) !== expectSha256.toLowerCase()) throw new HttpError(400, 'Content does not match the sha256 the upload was signed for')
  const data = await keepsExif(db, workspaceId) ? new Uint8Array(sent) : stripExif(new Uint8Array(sent)) as Uint8Array<ArrayBuffer>
  const sha256 = await sha256Hex(data)
  const [existing] = await db.select().from(t.file).where(eq(t.file.sha256, sha256))
  // Same bytes from another workspace: stored once, now visible here too.
  if (existing) { await shareFile(db, existing.id, workspaceId); return existing }
  const id = ulid()
  const r2Key = `files/${id}`
  const dims = (mime ?? '').startsWith('image/') ? imageSize(data, mime) : null
  const [covered] = await Promise.all([
    previews ? keepPreviews(bucket, id, { mime, ...dims }, previews) : null,
    bucket.put(r2Key, data, { httpMetadata: { contentType: mime || 'application/octet-stream' } }),
  ])
  const size = dims ?? covered
  // A fresh upload is referenced by nothing until the page that uses it saves; it is not an orphan yet.
  const row = { id, r2Key, sha256, size: data.byteLength, mime: mime || 'application/octet-stream', name, createdAt: Date.now(), orphanSince: null, width: size?.width ?? null, height: size?.height ?? null, poster: covered ? true : null }
  try {
    await db.batch([db.insert(t.file).values(row), db.insert(t.fileWorkspace).values({ fileId: id, workspaceId })])
  } catch (e) {
    // Another upload of the same bytes was stored meanwhile (sha256 is unique): that one is the file.
    const [first] = await db.select().from(t.file).where(eq(t.file.sha256, sha256))
    if (!first) throw e
    await deleteObjects(bucket, row)
    await shareFile(db, first.id, workspaceId)
    return first
  }
  return row
}

async function keepsExif(db: DB, workspaceId: string) {
  const [ws] = await db.select({ keepExif: t.workspace.keepExif }).from(t.workspace).where(eq(t.workspace.id, workspaceId))
  return ws?.keepExif ?? false
}

/** The stored file with these bytes, now also in this workspace; null when there is none. `name` is for a cleaned copy. */
export async function reuseFile(db: DB, bucket: R2Bucket, workspaceId: string, sha256: string, name: string) {
  const [row] = await db.select().from(t.file).where(eq(t.file.sha256, sha256.toLowerCase()))
  if (!row) return null
  if (await keepsExif(db, workspaceId)) { await shareFile(db, row.id, workspaceId); return row }
  // It may have been stored with its capture info, by a workspace that keeps it or before there was a choice.
  const obj = await bucket.get(row.r2Key)
  return obj && await uploadFile(db, bucket, workspaceId, await obj.arrayBuffer(), name, row.mime)
}

// Types a browser may show in place; everything else downloads.
const INLINE_MIME = /^(image|video|audio)\//

const FOREVER = 'public, max-age=31536000, immutable'
/** A thumbnail may be made again at the same address: other browsers show the old one for a day, then once more while they ask. */
const A_DAY = 'public, max-age=86400, stale-while-revalidate=2592000'
/** The original in place of a thumbnail there may be any time. */
const FOR_NOW = 'public, max-age=300'

const fileHeaders = (mime: string, name: string, cache = FOREVER) => ({
  'content-type': mime,
  'cache-control': cache,
  'content-disposition': `${INLINE_MIME.test(mime) ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`,
  // Files are served from the admin origin. An uploaded SVG or HTML opened directly would otherwise
  // run script with the admin session; sandbox gives the document an opaque origin, no scripts.
  'content-security-policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; media-src 'self'; sandbox",
  'x-content-type-options': 'nosniff',
})

/**
 * The bytes a Range header asks of a file of `size`, both ends included; 'none' when they lie outside it. Null serves the
 * whole file, which is allowed for any header: several ranges, or one that is not understood.
 */
export function readRange(header: string | undefined, size: number): { start: number, end: number } | 'none' | null {
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '') ?? []
  if (!from && !to || (from && to && Number(to) < Number(from))) return null
  const start = from ? Number(from) : Math.max(0, size - Number(to))
  const end = from && to ? Math.min(Number(to), size - 1) : size - 1
  return start > end ? 'none' : { start, end }
}

const previewName = (name: string, mime: string) => name.replace(/\.[^.]*$/, '') + (mime === 'image/jpeg' ? '.jpg' : '.webp')
/** A stored thumbnail or cover of the file called `name`. */
function servePreview(o: R2ObjectBody, name: string, cache?: string) {
  const mime = o.httpMetadata?.contentType ?? 'image/webp'
  return new Response(o.body, { headers: { ...fileHeaders(mime, previewName(name, mime), cache), etag: o.httpEtag } })
}

/** For bucket.get: leave out the body when the browser says it has it, which `had` then answers. */
const unlessHad = (ifNoneMatch: string | undefined): R2GetOptions => {
  const etag = /"([^"]+)"/.exec(ifNoneMatch ?? '')?.[1]
  return etag ? { onlyIf: { etagDoesNotMatch: etag } } : {}
}
const hasBody = (o: R2Object | R2ObjectBody): o is R2ObjectBody => 'body' in o
const had = (o: R2Object, cache: string) => new Response(null, { status: 304, headers: { etag: o.httpEtag, 'cache-control': cache } })

/** The cover of a video. One without may get it any time, so that answer is not to be kept. */
export async function servePoster(db: DB, bucket: R2Bucket, id: string): Promise<Response> {
  const [row] = await db.select({ id: t.file.id, name: t.file.name, poster: t.file.poster }).from(t.file).where(eq(t.file.id, id))
  return coverOf(bucket, row)
}
async function coverOf(bucket: R2Bucket, row: { id: string, name: string, poster: boolean | null } | undefined): Promise<Response> {
  const stored = row?.poster ? await bucket.get(posterKey(row.id)) : null
  return stored ? servePreview(stored, row!.name) : new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } })
}

/**
 * A file, or with `w` one of THUMB_WIDTHS, its thumbnail. Those a browser did not make at the upload are made once by the
 * Images binding and kept in R2, so each costs one transformation ever. Anything that cannot or need not be thumbnailed,
 * and any transform failure (the free plan's monthly limit, an original over LARGE_PICTURE), falls back to the original;
 * so does one not made yet while read-only, for a thumbnail that cannot be kept would be made on every view.
 * A video has its cover for every width, since pages show whatever file stands for them this way.
 * `range` is the request's Range header, without which videos cannot be seeked and Safari on iPhone plays none. Thumbnails
 * are always sent whole. `ifNoneMatch` is that header, for the addresses whose answer may change.
 */
export async function serveFile(db: DB, bucket: R2Bucket, images: ImagesBinding | undefined, readOnly: boolean, id: string, w?: number, range?: string, ifNoneMatch?: string): Promise<Response> {
  const [row] = await db.select().from(t.file).where(eq(t.file.id, id))
  if (!row) return new Response('Not found', { status: 404 })
  if (w && (THUMB_WIDTHS as readonly number[]).includes(w) && row.mime.startsWith('video/')) return coverOf(bucket, row)
  let cache = FOREVER
  if (w && (THUMB_WIDTHS as readonly number[]).includes(w) && thumbShrinks(row, w)) {
    const stored = await bucket.get(thumbKey(id, w), unlessHad(ifNoneMatch))
    if (stored) return hasBody(stored) ? servePreview(stored, row.name, A_DAY) : had(stored, A_DAY)
    cache = FOR_NOW
    if (images && !readOnly) try {
      const src = await bucket.get(row.r2Key)
      if (!src) return new Response('Not found', { status: 404 })
      // Without a quality the binding answers with lossless WebP, five times the size, whatever its documentation says.
      const out = await images.input(src.body).transform({ width: w }).output({ format: 'image/webp', quality: 85 })
      // The service copies the original's location into the thumbnail.
      const bytes = stripExif(new Uint8Array(await new Response(out.image()).arrayBuffer())) as Uint8Array<ArrayBuffer>
      const kept = await bucket.put(thumbKey(id, w), bytes, { httpMetadata: { contentType: 'image/webp' } })
      return new Response(bytes, { headers: { ...fileHeaders('image/webp', previewName(row.name, 'image/webp'), A_DAY), etag: kept.httpEtag } })
    } catch (e) {
      console.warn('thumbnail failed', id, w, e)
    }
  }
  const part = readRange(range, row.size)
  if (part === 'none') return new Response(null, { status: 416, headers: { 'content-range': `bytes */${row.size}` } })
  // The original may be tens of megabytes: not to be sent again each time FOR_NOW is over.
  const obj = await bucket.get(row.r2Key, part ? { range: { offset: part.start, length: part.end - part.start + 1 } } : cache === FOR_NOW ? unlessHad(ifNoneMatch) : {})
  if (!obj) return new Response('Not found', { status: 404 })
  if (!hasBody(obj)) return had(obj, cache)
  return new Response(obj.body, { status: part ? 206 : 200, headers: {
    ...fileHeaders(row.mime, row.name, cache), etag: obj.httpEtag, 'accept-ranges': 'bytes',
    ...(part ? { 'content-range': `bytes ${part.start}-${part.end}/${row.size}` } : {}),
  } })
}

const deleteObjects = (bucket: R2Bucket, row: { id: string, r2Key: string }) =>
  bucket.delete([row.r2Key, ...previewKeys(row.id)])

const GRACE_MS = 60 * 60 * 1000

/** The file is a workspace's icon: that is no content, so it has no file_ref. `file` is its id, in SQL. */
const isIcon = (file: SQL, workspaceId?: string) => sql`exists (select 1 from workspace i where instr(i.icon, ${file})${workspaceId ? sql` and i.id = ${workspaceId}` : sql``})`
const THIS_FILE = sql`"file"."id"`

/**
 * Garbage pass, run by cron or on demand:
 * 1. content rows no slot points at (left behind by the coalescing window) are deleted, with their file refs;
 * 2. files no remaining content mentions, and no workspace has as its icon, are marked orphan. Orphans are only listed, never deleted here.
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
    sql`not exists (select 1 from ${t.fileRef} where ${t.fileRef.fileId} = ${t.file.id})`, sql`not ${isIcon(THIS_FILE)}`,
  ))
  await db.update(t.file).set({ orphanSince: null }).where(and(
    isNotNull(t.file.orphanSince), sql`(exists (select 1 from ${t.fileRef} where ${t.fileRef.fileId} = ${t.file.id}) or ${isIcon(THIS_FILE)})`,
  ))
  return { contentDeleted: dead.length }
}

const ownedBy = (workspaceId: string) => sql`exists (select 1 from file_workspace fw where fw.file_id = "file"."id" and fw.workspace_id = ${workspaceId})`

export async function listOrphans(db: DB, workspaceId: string) {
  return db.select().from(t.file).where(and(isNotNull(t.file.orphanSince), ownedBy(workspaceId), sql`not ${isIcon(THIS_FILE)}`)).orderBy(t.file.orphanSince)
}

/**
 * Take a file away from a workspace. The bytes go only when no workspace has the file any more; until then the
 * others keep it untouched.
 */
async function release(db: DB, bucket: R2Bucket, row: typeof t.file.$inferSelect, workspaceId: string) {
  await db.delete(t.fileWorkspace).where(and(eq(t.fileWorkspace.fileId, row.id), eq(t.fileWorkspace.workspaceId, workspaceId)))
  const [other] = await db.select({ ws: t.fileWorkspace.workspaceId }).from(t.fileWorkspace).where(eq(t.fileWorkspace.fileId, row.id)).limit(1)
  if (other) return
  await deleteObjects(bucket, row)
  await db.batch([db.delete(t.fileRef).where(eq(t.fileRef.fileId, row.id)), db.delete(t.file).where(eq(t.file.id, row.id))])
}

export async function deleteOrphans(db: DB, bucket: R2Bucket, workspaceId: string, ids: string[]) {
  const deleted: string[] = []
  for (const id of ids) {
    // Re-check at delete time: a page may have started using the file since it was listed.
    const [row] = await db.select().from(t.file).where(and(eq(t.file.id, id), isNotNull(t.file.orphanSince), ownedBy(workspaceId),
      sql`not exists (select 1 from ${t.fileRef} where ${t.fileRef.fileId} = ${t.file.id})`, sql`not ${isIcon(THIS_FILE)}`))
    if (!row) continue
    await release(db, bucket, row, workspaceId)
    deleted.push(id)
  }
  return deleted
}

// ---- file manager ----

/** Live pages of the workspace whose current revision references the file (body or properties). `file` is its id, in SQL. */
const currentUse = (workspaceId: string, file: SQL) => sql`(select count(distinct p.id) from ${CURRENT_USE} where r.file_id = ${file} and p.workspace_id = ${workspaceId})`

export interface FileQuery { q?: string, kind?: 'image' | 'other' | 'orphan' | 'unused', sort?: 'new' | 'old' | 'big' | 'name', offset?: number, limit?: number }

/** Files of one workspace. */
export async function listFiles(db: DB, workspaceId: string, query: FileQuery) {
  const where = and(
    ownedBy(workspaceId),
    query.q ? sql`${t.file.name} like ${'%' + query.q.replace(/[\\%_]/g, m => '\\' + m) + '%'} escape '\\'` : undefined,
    query.kind === 'image' ? sql`${t.file.mime} like 'image/%'` : undefined,
    query.kind === 'other' ? sql`${t.file.mime} not like 'image/%'` : undefined,
    query.kind === 'orphan' ? and(isNotNull(t.file.orphanSince), sql`not ${isIcon(THIS_FILE)}`) : undefined,
    // Not used by any current page, though history may still point at it.
    query.kind === 'unused' ? sql`${currentUse(workspaceId, THIS_FILE)} = 0 and not ${isIcon(THIS_FILE, workspaceId)}` : undefined,
  )
  const order = { new: desc(t.file.createdAt), old: t.file.createdAt, big: desc(t.file.size), name: t.file.name }[query.sort ?? 'new']
  const rows = await db.select({ id: t.file.id, name: t.file.name, mime: t.file.mime, size: t.file.size, width: t.file.width, height: t.file.height, poster: t.file.poster, createdAt: t.file.createdAt, orphanSince: t.file.orphanSince })
    .from(t.file).where(where).orderBy(order).limit(query.limit ?? 60).offset(query.offset ?? 0)
  // Apart from the query above, which would count for every file of the workspace before it sorts and cuts.
  const used = await db.all<{ id: string, n: number }>(sql`select j.value as id, ${currentUse(workspaceId, sql`j.value`)} as n from json_each(${JSON.stringify(rows.map(r => r.id))}) j`)
  const pages = new Map(used.map(u => [u.id, u.n]))
  const count = (which: SQL | undefined) => db.select({ n: sql<number>`count(*)`, bytes: sql<number>`coalesce(sum(${t.file.size}), 0)` }).from(t.file).where(which)
  const [all] = await count(ownedBy(workspaceId))
  const [total] = query.q || query.kind ? await count(where) : [all]
  return { files: rows.map(r => ({ ...r, pages: pages.get(r.id) ?? 0 })), matched: total.n, total: all }
}

/** A file the workspace has, or 404. */
export async function workspaceFile(db: DB, workspaceId: string, id: string) {
  const [row] = await db.select().from(t.file).where(and(eq(t.file.id, id), ownedBy(workspaceId)))
  if (!row) throw new HttpError(404, '文件不存在')
  return row
}

/**
 * The same for a change to how a picture looks wherever it is shown. Workspaces share a file, and one must not change what
 * another sees: the person has to be an owner or member of every one that has it.
 */
async function fileToRestyle(db: DB, workspaceId: string, id: string, userId: string) {
  const row = await workspaceFile(db, workspaceId, id)
  const [elsewhere] = await db.all(sql`
    select 1 from file_workspace w
      left join workspace_member m on m.workspace_id = w.workspace_id and m.user_id = ${userId} and m.role in ('owner', 'member')
    where w.file_id = ${id} and m.user_id is null limit 1`)
  if (elsewhere) throw new HttpError(403, '这个文件也在别的工作区里，而你不是那里的所有者或成员。改动会影响那里看到的样子，所以不能修改。')
  return row
}

/** Pixel size, type, face and whether there is a cover, of a workspace's files, by id; unknown ids are left out. */
export async function filesInfo(db: DB, workspaceId: string, ids: string[]) {
  const rows = (await Promise.all(chunk([...new Set(ids)], 1).map(c =>
    db.select({ id: t.file.id, width: t.file.width, height: t.file.height, mime: t.file.mime, face: t.file.face, poster: t.file.poster }).from(t.file).where(and(inArray(t.file.id, c), ownedBy(workspaceId)))))).flat()
  return Object.fromEntries(rows.map(({ id, ...f }) => [id, f]))
}

const UNSEEN_PAGE = 100
/**
 * Pictures nobody has looked for a face in, or videos nobody has tried to make a cover of, newest first, in workspaces
 * `userId` may edit; `before` continues after an id.
 */
export async function unseenFiles(db: DB, userId: string, kind: 'image' | 'video', before?: string) {
  // Spelled as in file_unseen_idx and file_no_poster_idx, or SQLite reads the whole table instead.
  const unseen = kind === 'video' ? sql`f.poster is null and f.mime like 'video/%'` : sql`f.face is null and f.mime like 'image/%'`
  return db.all<{ id: string, workspaceId: string }>(sql`
    select f.id as id, min(w.workspace_id) as workspaceId
    from file f cross join file_workspace w on w.file_id = f.id
      join workspace_member m on m.workspace_id = w.workspace_id and m.user_id = ${userId} and m.role in ('owner', 'member')
    where ${unseen} ${before ? sql`and f.id < ${before}` : sql``}
    group by f.id order by f.id desc limit ${UNSEEN_PAGE}`)
}

const LARGE_PAGE = 50
/**
 * Pictures too large for the server to make thumbnails of that have none, in workspaces `userId` may edit, for a browser to
 * make them. `upTo` is how far this looked: the next call starts `after` it, and so reads only newer files.
 */
export async function largeFiles(db: DB, bucket: R2Bucket, userId: string, after: string) {
  const [{ newest }] = await db.select({ newest: sql<string>`coalesce(max(${t.file.id}), ${after})` }).from(t.file)
  // From the ids on (cross join): no index has the size, and going by the workspace's files would read them all.
  const rows = await db.all<{ id: string, workspaceId: string }>(sql`
    select f.id as id, min(w.workspace_id) as workspaceId
    from file f cross join file_workspace w on w.file_id = f.id
      join workspace_member m on m.workspace_id = w.workspace_id and m.user_id = ${userId} and m.role in ('owner', 'member')
    where f.id > ${after} and f.id <= ${newest} and f.size > ${LARGE_PICTURE} and f.width > ${THUMB_WIDTHS[0]}
      and f.mime in ('image/jpeg', 'image/png', 'image/webp')
    group by f.id order by f.id limit ${LARGE_PAGE}`)
  const made = await Promise.all(rows.map(f => bucket.head(thumbKey(f.id, THUMB_WIDTHS[0]))))
  return { files: rows.filter((_, i) => !made[i]), upTo: rows.length === LARGE_PAGE ? rows.at(-1)!.id : newest }
}

/**
 * Keep the thumbnails a browser made of a stored picture; answers with the widths kept. Asked for by a person, they replace
 * those there are, and one that did not come or does not fit is deleted, to be made by the server when it is next shown.
 * With `fill` they only go where there is none.
 */
export async function redoThumbs(db: DB, bucket: R2Bucket, workspaceId: string, id: string, userId: string, thumbs: Previews['thumbs'], fill: boolean) {
  const row = await (fill ? workspaceFile(db, workspaceId, id) : fileToRestyle(db, workspaceId, id, userId))
  if (!THUMB_WIDTHS.some(w => thumbShrinks(row, w))) throw new HttpError(400, '这个文件没有缩略图')
  return { made: await replaceThumbs(bucket, row, thumbs, fill) }
}

const NOT_A_FACE = 'face 须是 [] 或 [x, y, w, h]，各数在 0–1 之间'
/**
 * Note the face a browser found in a picture. Only the first answer counts: workspaces share a file, and one must not change
 * what another sees. One set by hand therefore stays.
 */
export async function noteFace(db: DB, workspaceId: string, id: string, face: unknown) {
  if (!isFace(face)) throw new HttpError(400, NOT_A_FACE)
  await workspaceFile(db, workspaceId, id)
  const noted = await db.update(t.file).set({ face }).where(and(eq(t.file.id, id), isNull(t.file.face))).returning()
  // Without a face everything looks as it did.
  if (noted.length && face.length) {
    await reconsiderLead(db, noted[0])
    await bumpEpochOfFile(db, id)
  }
  return { noted: noted.length > 0 }
}

/** Set the face in a picture by hand, or with [] that there is none, whatever was noted before. */
export async function setFace(db: DB, workspaceId: string, id: string, userId: string, face: unknown) {
  if (!isFace(face)) throw new HttpError(400, NOT_A_FACE)
  const row = await fileToRestyle(db, workspaceId, id, userId)
  if (!row.mime.startsWith('image/')) throw new HttpError(400, '只有图片可以框选人脸')
  await db.update(t.file).set({ face }).where(eq(t.file.id, id))
  await pictureChanged(db, id)
  await bumpEpochOfFile(db, id)
  return { noted: true }
}

/** Note the cover a browser made of a video, or with null that it cannot read it. Only the first answer counts, as for faces. */
export async function notePoster(db: DB, bucket: R2Bucket, workspaceId: string, id: string, poster: Poster | null) {
  const row = await workspaceFile(db, workspaceId, id)
  if (!row.mime.startsWith('video/')) throw new HttpError(400, '只有视频有封面')
  if (row.poster !== null) return { noted: false }
  if (poster) {
    const contentType = posterType(poster)
    if (!contentType) throw new HttpError(400, '封面须是 WebP 或 JPEG，尺寸与视频相符')
    // Of two answers at once, the first stays.
    await bucket.put(posterKey(id), poster.data, { httpMetadata: { contentType }, onlyIf: { etagDoesNotMatch: '*' } })
  }
  const noted = await db.update(t.file).set({ poster: !!poster, ...(poster ? { width: poster.width, height: poster.height } : {}) })
    .where(and(eq(t.file.id, id), isNull(t.file.poster))).returning({ id: t.file.id })
  if (noted.length && poster) {
    await pictureChanged(db, id)
    await bumpEpochOfFile(db, id)
  }
  return { noted: noted.length > 0 }
}

/** Where a file is used in a workspace: pages whose current revision has it, and whether older revisions also do. */
export async function fileUsage(db: DB, workspaceId: string, id: string) {
  const row = await workspaceFile(db, workspaceId, id)
  const current = await db.all<{ id: string, title: string }>(sql`select distinct p.id as id, p.title as title from ${CURRENT_USE} where r.file_id = ${id} and p.workspace_id = ${workspaceId}`)
  const [hist] = await db.select({ n: sql<number>`count(*)` }).from(t.fileRef).where(eq(t.fileRef.fileId, id))
  return { file: row, pages: current, inHistory: hist.n > 0 }
}

export async function renameFile(db: DB, workspaceId: string, id: string, name: string) {
  await workspaceFile(db, workspaceId, id)
  const clean = name.trim().replace(/[\\/]/g, '_').slice(0, 200)
  if (!clean) throw new HttpError(400, '文件名不能为空')
  await db.update(t.file).set({ name: clean }).where(eq(t.file.id, id))
  await bumpEpochOfFile(db, id)
  return { id, name: clean }
}

/**
 * Delete a file from a workspace. Pages still showing it would get broken images, so that needs `force`; the
 * affected pages are returned either way. The bytes and their history references go once no workspace has it.
 */
export async function deleteFile(db: DB, bucket: R2Bucket, workspaceId: string, id: string, force: boolean) {
  const usage = await fileUsage(db, workspaceId, id)
  const [icon] = await db.all(sql`select 1 where ${isIcon(sql`${id}`, workspaceId)}`)
  if (icon) throw new HttpError(409, '它是这个工作区的图标，请先在设置里换掉图标，再删除')
  if (usage.pages.length && !force) throw new HttpError(409, '文件仍被页面使用', { pages: usage.pages })
  await release(db, bucket, usage.file, workspaceId)
  await bumpEpoch(db, workspaceId)
  return { deleted: id, brokenPages: usage.pages }
}

/** Fill in image sizes for files uploaded before they were recorded. Returns how many were updated. */
export async function backfillImageSizes(db: DB, bucket: R2Bucket, limit: number) {
  const rows = await db.select({ id: t.file.id, r2Key: t.file.r2Key, mime: t.file.mime }).from(t.file)
    .where(and(sql`${t.file.mime} like 'image/%'`, isNull(t.file.width))).limit(limit)
  let updated = 0
  for (const r of rows) {
    const obj = await bucket.get(r.r2Key)
    const dims = obj ? imageSize(new Uint8Array(await obj.arrayBuffer()), r.mime) : null
    // Unreadable images get 0×0 so they are not retried forever.
    await db.update(t.file).set({ width: dims?.width ?? 0, height: dims?.height ?? 0 }).where(eq(t.file.id, r.id))
    if (dims) updated++
  }
  if (updated) await bumpSharedEpoch(db)
  return { processed: rows.length, updated }
}
