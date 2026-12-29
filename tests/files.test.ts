import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import type { DB } from '../src/server/db'
import { deleteFile, deleteOrphans, fileUsage, largeFiles, listFiles, listOrphans, noteFace, notePoster, redoThumbs, serveFile, servePoster, setFace, sweep, unseenFiles, uploadFile } from '../src/server/core/files'
import { CURRENT_USE, createPage, deletePage, loadPage, savePage } from '../src/server/core/pages'
import { queryRows } from '../src/server/core/collections'
import { withLive } from '../src/server/live/notify'
import type { ChangeMessage } from '../src/server/live/hub'
import { LARGE_PICTURE, SYS, posterSize, type Face, type ViewDef } from '../src/shared/model'
import { galleryCover } from '../src/shared/view'
import { keepPreviews, previewKeys, thumbKey, type Previews } from '../src/server/core/previews'

/** The part of R2 the file code uses. */
function memoryBucket() {
  const objects = new Map<string, { bytes: Uint8Array<ArrayBuffer>, httpMetadata: { contentType?: string } }>()
  const about = (x: { bytes: Uint8Array<ArrayBuffer>, httpMetadata: object }) => { const etag = String(Bun.hash(x.bytes)); return { etag, httpEtag: `"${etag}"`, httpMetadata: x.httpMetadata } }
  return { objects, bucket: {
    get: async (key: string, o?: { range?: { offset: number, length: number }, onlyIf?: { etagDoesNotMatch: string } }) => {
      const x = objects.get(key)
      if (!x) return null
      if (o?.onlyIf?.etagDoesNotMatch === about(x).etag) return about(x)
      return { ...about(x), body: o?.range ? x.bytes.slice(o.range.offset, o.range.offset + o.range.length) : x.bytes }
    },
    head: async (key: string) => { const x = objects.get(key); return x ? about(x) : null },
    put: async (key: string, bytes: Uint8Array<ArrayBuffer>, o?: { httpMetadata?: { contentType?: string }, onlyIf?: object }) => { if (!o?.onlyIf || !objects.has(key)) objects.set(key, { bytes: bytes.slice(), httpMetadata: o?.httpMetadata ?? {} }); return about(objects.get(key)!) },
    delete: async (keys: string | string[]) => { for (const k of [keys].flat()) objects.delete(k) },
  } as unknown as R2Bucket }
}

function setup() {
  const sqlite = new Database(':memory:')
  for (const f of readdirSync('migrations').filter(f => f.endsWith('.sql')).sort()) sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'))
  const db = drizzle(sqlite) as unknown as DB
  ;(db as unknown as { batch: unknown }).batch = async (qs: PromiseLike<unknown>[]) => { const out = []; for (const q of qs) out.push(await q); return out }
  sqlite.exec(`insert into workspace (id, name, created_at) values ('W', 'w', 0), ('V', 'v', 0)`)
  return { sqlite, db, ...memoryBucket() }
}

describe('a Range of a file', () => {
  const ask = async (range?: string) => {
    const { db, bucket } = setup()
    const { id } = await uploadFile(db, bucket, 'W', new TextEncoder().encode('0123456789').buffer as ArrayBuffer, 'a.txt', 'text/plain')
    const r = await serveFile(db, bucket, undefined, false, id, undefined, range)
    return [r.status, r.headers.get('content-range'), await r.text()]
  }
  test('both ends, an open end, the last bytes, an end past the file', async () => {
    expect(await ask('bytes=0-1')).toEqual([206, 'bytes 0-1/10', '01'])
    expect(await ask('bytes=7-')).toEqual([206, 'bytes 7-9/10', '789'])
    expect(await ask('bytes=-3')).toEqual([206, 'bytes 7-9/10', '789'])
    expect(await ask('bytes=-99')).toEqual([206, 'bytes 0-9/10', '0123456789'])
    expect(await ask('bytes=8-99')).toEqual([206, 'bytes 8-9/10', '89'])
  })
  test('outside the file', async () => {
    expect(await ask('bytes=10-')).toEqual([416, 'bytes */10', ''])
    expect(await ask('bytes=-0')).toEqual([416, 'bytes */10', ''])
  })
  test('none, several or a malformed one: the whole file', async () => {
    for (const range of [undefined, 'bytes=0-1,3-4', 'bytes=5-2', 'bytes=-', 'items=0-1']) expect(await ask(range)).toEqual([200, null, '0123456789'])
  })
})

/** Only the headers of pictures this size; `mark` tells one from another. */
const u16 = (n: number) => [n >> 8, n & 255], u24le = (n: number) => [n & 255, n >> 8 & 255, n >> 16]
const jpeg = (w: number, h: number, mark = 0) => new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, ...u16(h), ...u16(w), mark, ...Array(20).fill(0)])
const webp = (w: number, h: number) => new Uint8Array([...Buffer.from('RIFF\0\0\0\0WEBPVP8X'), 10, 0, 0, 0, 0, 0, 0, 0, ...u24le(w - 1), ...u24le(h - 1), 0])
const png = (w: number, h: number) => new Uint8Array([0x89, ...Buffer.from('PNG\r\n\x1a\n\0\0\0\rIHDR'), 0, 0, ...u16(w), 0, 0, ...u16(h), ...Array(9).fill(0)])
const only = (w: number, data: Uint8Array): Previews => ({ thumbs: [{ w, data }], poster: null })
const cover = (width: number, height: number, data: Uint8Array): Previews => ({ thumbs: [], poster: { width, height, data } })

test('of the previews sent along, only those that fit the file are kept, with their own type', async () => {
  const kept = async (previews: Previews, file: { mime: string, width?: number, height?: number } = { mime: 'image/jpeg', width: 4000, height: 3000 }) => {
    const { bucket, objects } = memoryBucket()
    await keepPreviews(bucket, 'F', file, previews)
    return [...objects.values()].map(o => o.httpMetadata.contentType)
  }
  expect(await kept(only(320, webp(320, 240)))).toEqual(['image/webp'])
  expect(await kept(only(320, jpeg(320, 241)))).toEqual(['image/jpeg'])
  // Turned by its EXIF orientation.
  expect(await kept(only(320, webp(320, 427)))).toEqual(['image/webp'])
  for (const wrong of [webp(300, 240), webp(320, 320), png(320, 240), new Uint8Array(40), new Uint8Array(0)]) expect(await kept(only(320, wrong))).toEqual([])
  expect(await kept(only(800, webp(800, 600)), { mime: 'image/jpeg', width: 800, height: 600 })).toEqual([])
  expect(await kept(only(320, webp(320, 240)), { mime: 'image/heic' })).toEqual([])
  expect(await kept(cover(1080, 1920, webp(480, 853)), { mime: 'video/mp4' })).toEqual(['image/webp'])
  expect(await kept(cover(320, 240, webp(320, 240)), { mime: 'video/mp4' })).toEqual(['image/webp'])
  expect(await kept(cover(1080, 1920, webp(1080, 1920)), { mime: 'video/mp4' })).toEqual([])
  expect(await kept(cover(1080, 1920, webp(1080, 853)), { mime: 'video/mp4' })).toEqual([])
  expect(await kept(cover(NaN, 0, webp(480, 853)), { mime: 'video/mp4' })).toEqual([])
  expect(await kept(cover(1080, 1920, webp(480, 853)))).toEqual([])
})

test('a file stored before keeps its thumbnails, whoever uploads it again', async () => {
  const { db, bucket, objects } = setup()
  const upload = (ws: string, mark: number) => uploadFile(db, bucket, ws, jpeg(4000, 3000).buffer, 'a.jpg', 'image/jpeg', undefined, only(320, jpeg(320, 240, mark)))
  const first = await upload('W', 1), again = await upload('V', 2)
  expect(again.id).toBe(first.id)
  expect(objects.get(thumbKey(first.id, 320))!.bytes).toEqual(jpeg(320, 240, 1))
  const r = await serveFile(db, bucket, undefined, false, first.id, 320)
  expect([r.headers.get('content-type'), new Uint8Array(await r.arrayBuffer())]).toEqual(['image/jpeg', jpeg(320, 240, 1)])
})

describe('thumbnails made again', () => {
  const at = async () => {
    const s = setup()
    s.sqlite.exec(`insert into workspace_member (workspace_id, user_id, role, created_at) values ('W', 'U', 'member', 0), ('V', 'U', 'guest', 0), ('V', 'O', 'owner', 0)`)
    const { id } = await uploadFile(s.db, s.bucket, 'W', jpeg(4000, 3000).buffer, 'a.jpg', 'image/jpeg', undefined,
      { thumbs: [{ w: 320, data: jpeg(320, 240, 1) }, { w: 800, data: jpeg(800, 600, 1) }], poster: null })
    const kept = () => [320, 800, 1600].map(w => s.objects.get(thumbKey(id, w))?.bytes[11] ?? null)
    const redo = (thumbs: [number, Uint8Array][], fill = false) => redoThumbs(s.db, s.bucket, 'W', id, 'U', thumbs.map(([w, data]) => ({ w, data })), fill)
    return { ...s, id, kept, redo }
  }
  test('by hand: those that fit replace the old ones, the others go', async () => {
    const { kept, redo } = await at()
    expect(kept()).toEqual([1, 1, null])
    expect(await redo([[320, jpeg(320, 240, 2)], [800, jpeg(800, 800, 2)], [1600, jpeg(1600, 1200, 2)]])).toEqual({ made: [320, 1600] })
    expect(kept()).toEqual([2, null, 2])
  })
  test('in the background: only where there is none', async () => {
    const { kept, redo } = await at()
    await redo([[320, jpeg(320, 240, 2)], [1600, jpeg(1600, 1200, 2)]], true)
    expect(kept()).toEqual([1, 1, 2])
  })
  test('nor a face set, where another workspace has the file that the person may not edit', async () => {
    const { sqlite, db, id, kept, redo } = await at()
    sqlite.exec(`insert into file_workspace (file_id, workspace_id) values ('${id}', 'V')`)
    const face = () => setFace(db, 'W', id, 'U', [0.1, 0.1, 0.15, 0.2])
    expect(redo([[320, jpeg(320, 240, 2)]])).rejects.toMatchObject({ status: 403 })
    expect(face()).rejects.toMatchObject({ status: 403 })
    expect(kept()).toEqual([1, 1, null])
    // Filling a gap changes nothing anybody sees.
    await redo([[1600, jpeg(1600, 1200, 2)]], true)
    sqlite.exec(`update workspace_member set role = 'member' where workspace_id = 'V' and user_id = 'U'`)
    await redo([[320, jpeg(320, 240, 2)]])
    await face()
    expect(kept()).toEqual([2, null, null])
  })
  test('a browser that has the old one is told so until there is a new one', async () => {
    const { db, bucket, id, redo } = await at()
    const ask = (w: number, etag?: string | null) => serveFile(db, bucket, undefined, false, id, w, undefined, etag ?? undefined)
    const first = await ask(320), etag = first.headers.get('etag')
    expect(first.headers.get('cache-control')).not.toContain('immutable')
    expect([(await ask(320, etag)).status, (await ask(320, 'W/' + etag)).status]).toEqual([304, 304])
    await redo([[320, jpeg(320, 240, 2)], [800, jpeg(800, 600, 2)]])
    const again = await ask(320, etag)
    expect([again.status, new Uint8Array(await again.arrayBuffer())]).toEqual([200, jpeg(320, 240, 2)])
    // The original for want of a thumbnail: soon asked for again, and then not sent twice.
    const whole = await ask(1600)
    expect([whole.status, whole.headers.get('cache-control')]).toEqual([200, 'public, max-age=300'])
    expect((await ask(1600, whole.headers.get('etag'))).status).toBe(304)
    await redo([[1600, jpeg(1600, 1200, 2)]], true)
    expect((await ask(1600, whole.headers.get('etag'))).status).toBe(200)
  })
})

test('large pictures without thumbnails are handed out once, to those who may edit them', async () => {
  const { sqlite, db, bucket, objects } = setup()
  sqlite.exec(`insert into workspace_member (workspace_id, user_id, role, created_at) values ('W', 'U', 'member', 0), ('V', 'U', 'guest', 0)`)
  const add = (id: string, ws: string, size: number, mime = 'image/jpeg', width = 4000) =>
    sqlite.exec(`insert into file (id, r2_key, sha256, size, mime, name, created_at, width, height) values ('${id}', '${id}', '${id}', ${size}, '${mime}', 'x', 0, ${width}, 3000); insert into file_workspace values ('${id}', '${ws}')`)
  const large = LARGE_PICTURE + 1
  expect(await largeFiles(db, bucket, 'U', '')).toEqual({ files: [], upTo: '' })
  add('A', 'W', large); add('B', 'W', large); add('C', 'V', large); add('D', 'W', LARGE_PICTURE); add('E', 'W', large, 'image/tiff'); add('F', 'W', large, 'image/png', 300); add('G', 'W', large, 'image/png'); add('H', 'W', 5)
  objects.set(thumbKey('B', 320), { bytes: jpeg(320, 240), httpMetadata: {} })
  const ids = async (after: string) => { const { files, upTo } = await largeFiles(db, bucket, 'U', after); return [files.map(f => f.id + f.workspaceId).join(), upTo] }
  expect(await ids('')).toEqual(['AW,GW', 'H'])
  expect(await ids('A')).toEqual(['GW', 'H'])
  expect(await ids('H')).toEqual(['', 'H'])
})

describe('a face set by hand', () => {
  test('replaces what was found, and what is found later does not replace it', async () => {
    const { sqlite, db, bucket } = setup()
    sqlite.exec(`insert into workspace_member (workspace_id, user_id, role, created_at) values ('W', 'U', 'member', 0)`)
    const { id } = await uploadFile(db, bucket, 'W', jpeg(4000, 3000).buffer, 'a.jpg', 'image/jpeg')
    const face = () => JSON.parse((sqlite.query('select face from file').get() as { face: string }).face)
    const hand: Face = [0.3, 0.3, 0.15, 0.2], found: Face = [0.5, 0.5, 0.15, 0.2]
    await noteFace(db, 'W', id, found)
    await setFace(db, 'W', id, 'U', hand)
    expect(face()).toEqual(hand)
    expect(await noteFace(db, 'W', id, found)).toEqual({ noted: false })
    await setFace(db, 'W', id, 'U', [])
    expect(await noteFace(db, 'W', id, found)).toEqual({ noted: false })
    expect(face()).toEqual([])
    expect(setFace(db, 'W', id, 'U', [0.9, 0.9, 0.5, 0.5])).rejects.toMatchObject({ status: 400 })
  })
  test('settles whether a comic stands for its page, and moves the crop on cards that are open', async () => {
    const { sqlite, db, bucket } = setup()
    sqlite.exec(`insert into workspace_member (workspace_id, user_id, role, created_at) values ('W', 'U', 'member', 0)`)
    const { id } = await uploadFile(db, bucket, 'W', jpeg(800, 4000).buffer, 'a.jpg', 'image/jpeg')
    const col = await createPage(db, { userId: 'U', workspaceId: 'W', parentId: null, kind: 'collection', title: 'c', schema: { properties: [] } })
    const page = await createPage(db, { userId: 'U', parentId: col, kind: 'page', title: 'p', main: `![](upload:${id}.jpg)` })
    const set = async (face: Face) => {
      const told: ChangeMessage[] = []
      const hub = { idFromName: () => 'hub', get: () => ({ fetch: async (_: string, r: { body: string }) => { told.push(JSON.parse(r.body)); return new Response() } }) } as unknown as DurableObjectNamespace
      await withLive({ hub, rooms: hub, waitUntil: () => {} }, () => setFace(db, 'W', id, 'U', face))
      return told.map(m => [m.pageId, m.row?.coverFile, m.row?.faces?.[id]])
    }
    const one: Face = [0.1, 0.1, 0.5, 0.1], other: Face = [0.1, 0.6, 0.5, 0.1]
    expect(await set(one)).toEqual([[page, id, one]])
    expect(await set(other)).toEqual([[page, id, other]])
    expect(await set([])).toEqual([[page, null, undefined]])
  })
})

describe('the cover of a video that came without one', () => {
  const at = async () => {
    const s = setup()
    s.sqlite.exec(`insert into workspace_member (workspace_id, user_id, role, created_at) values ('W', 'U', 'member', 0)`)
    const { id } = await uploadFile(s.db, s.bucket, 'W', new TextEncoder().encode('video').buffer as ArrayBuffer, 'a.mp4', 'video/mp4')
    const waiting = async () => (await unseenFiles(s.db, 'U', 'video')).map(f => f.id)
    return { ...s, id, waiting, note: (poster: Previews['poster']) => notePoster(s.db, s.bucket, 'W', id, poster) }
  }
  test('the first one stays, and goes with the file', async () => {
    const { db, bucket, objects, id, waiting, note } = await at()
    const asked = () => Promise.all([servePoster(db, bucket, id), serveFile(db, bucket, undefined, false, id, 800)])
    for (const none of await asked()) expect([none.status, none.headers.get('cache-control')]).toEqual([404, 'no-store'])
    expect(await waiting()).toEqual([id])
    expect(note({ width: 1920, height: 1080, data: jpeg(100, 100) })).rejects.toMatchObject({ status: 400 })
    expect(await note({ width: 1920, height: 1080, data: jpeg(853, 480, 1) })).toEqual({ noted: true })
    expect(await note({ width: 1920, height: 1080, data: jpeg(853, 480, 2) })).toEqual({ noted: false })
    expect(await note(null)).toEqual({ noted: false })
    for (const kept of await asked()) expect(new Uint8Array(await kept.arrayBuffer())).toEqual(jpeg(853, 480, 1))
    expect(await waiting()).toEqual([])
    await deleteFile(db, bucket, 'W', id, false)
    expect(previewKeys(id).filter(k => objects.has(k))).toEqual([])
  })
  test('one no browser could read is not asked for again', async () => {
    const { note, waiting } = await at()
    expect(await note(null)).toEqual({ noted: true })
    expect(await waiting()).toEqual([])
    expect(await note({ width: 1920, height: 1080, data: jpeg(853, 480) })).toEqual({ noted: false })
  })
})

describe('the cover of a video stands for its page', () => {
  const at = async () => {
    const s = setup()
    const add = async (name: string, mime: string, data: Uint8Array) => (await uploadFile(s.db, s.bucket, 'W', data.slice().buffer as ArrayBuffer, name, mime)).id
    const video = (n: number) => add(`${n}.mp4`, 'video/mp4', new TextEncoder().encode(`video ${n}`))
    const note = (id: string, width: number, height: number) => notePoster(s.db, s.bucket, 'W', id, { width, height, data: jpeg(...Object.values(posterSize(width, height)) as [number, number]) })
    const lead = (id: string) => s.sqlite.query('select cover_file as file, image_count as images from page where id = ?').get(id)
    return { ...s, add, video, note, lead }
  }
  const body = (videos: string[], pictures: string[]) => [...videos.map(id => `::video{src="upload:${id}.mp4"}`), ...pictures.map(id => `![](upload:${id}.png)`)].join('\n\n')

  test('only where no picture can: the first one that has a cover of a fitting shape', async () => {
    const { db, add, video, note, lead } = await at()
    const [bare, strip, first, second] = [await video(1), await video(2), await video(3), await video(4)]
    await note(strip, 1920, 400)
    await note(first, 1920, 1080)
    await note(second, 1080, 1920)
    const icon = await add('icon.png', 'image/png', png(64, 64)), picture = await add('p.png', 'image/png', png(800, 600))
    const page = async (videos: string[], pictures: string[]) => lead(await createPage(db, { userId: 'U', workspaceId: 'W', parentId: null, kind: 'page', title: 'p', main: body(videos, pictures) }))
    expect(await page([bare, strip, first, second], [icon])).toEqual({ file: first, images: 1 })
    expect(await page([first], [icon, picture])).toEqual({ file: picture, images: 2 })
    expect(await page([bare, strip], [])).toEqual({ file: null, images: 0 })
  })

  test('a cover that comes later reaches the pages it is on, and those who have them open', async () => {
    const { db, video, note, lead } = await at()
    const id = await video(1), schema = { properties: [{ id: 'p_files', name: 'Files', type: 'files' as const }] }
    const col = await createPage(db, { userId: 'U', workspaceId: 'W', parentId: null, kind: 'collection', title: 'c', schema })
    const add = (o: { main?: string, props?: Record<string, string[]> }) => createPage(db, { userId: 'U', parentId: col, kind: 'page', title: 'p', ...o })
    const inBody = await add({ main: body([id], []) }), inProps = await add({ props: { p_files: [id] } })
    const cards = async () => (await queryRows(db, col, schema, { pictures: true })).rows.map(r => ({ body: r.coverFile, property: galleryCover({ cover: 'p_files' } as ViewDef, r).url }))
    expect(await cards()).toEqual([{ body: null, property: null }, { body: null, property: null }])

    const told: ChangeMessage[] = []
    const hub = { idFromName: () => 'hub', get: () => ({ fetch: async (_: string, r: { body: string }) => { told.push(JSON.parse(r.body)); return new Response() } }) } as unknown as DurableObjectNamespace
    await withLive({ hub, rooms: hub, waitUntil: () => {} }, () => note(id, 1920, 1080))
    expect(lead(inBody)).toEqual({ file: id, images: 0 })
    expect(await cards()).toEqual([{ body: id, property: null }, { body: null, property: `/files/${id}?w=800` }])
    expect(told.map(m => m.row?.id).sort()).toEqual([inBody, inProps].sort())
    // What tells an open editor that this is no edit.
    for (const m of told) expect(m.shas).toEqual((await loadPage(db, m.pageId!)).shas as Record<string, string>)
  })
})

describe('where files are used', () => {
  test('counts live pages of the workspace whose current revision has the file', async () => {
    const { db, bucket } = setup()
    const add = async (name: string) => (await uploadFile(db, bucket, 'W', new TextEncoder().encode(name).buffer as ArrayBuffer, name, 'text/plain')).id
    const twice = await add('twice.txt'), once = await add('once.txt'), never = await add('never.txt')
    const page = (workspaceId: string, title: string, ...ids: string[]) => createPage(db, { userId: 'U', workspaceId, parentId: null, kind: 'page', title, main: ids.map(id => `[f](upload:${id})`).join('\n\n') })
    const a = await page('W', 'a', twice, once), b = await page('W', 'b', twice), trashed = await page('W', 'c', once, never), was = await page('W', 'd', never)
    await page('V', 'elsewhere', never)
    await deletePage(db, trashed, { userId: 'U', source: 'web' })
    await savePage(db, was, { userId: 'U', direct: true, forceNew: true, base: { main: (await loadPage(db, was)).shas.main }, slots: { main: 'gone' } })

    const list = async (q = {}) => Object.fromEntries((await listFiles(db, 'W', q)).files.map(f => [f.name, f.pages]))
    expect(await list()).toEqual({ 'twice.txt': 2, 'once.txt': 1, 'never.txt': 0 })
    expect(await list({ kind: 'unused' })).toEqual({ 'never.txt': 0 })
    expect((await fileUsage(db, 'W', twice)).pages.map(p => p.id).sort()).toEqual([a, b].sort())
    expect(await fileUsage(db, 'W', never)).toMatchObject({ pages: [], inHistory: true })
  })
  // Reading every page of the workspace for every file took the database past its limits, and other requests down with it.
  test('starts at the file and gets to the page by its id', () => {
    const { db } = setup()
    const plan = (db as unknown as { all(q: unknown): { detail: string }[] }).all(sql`explain query plan select p.id from ${CURRENT_USE} where r.file_id = 'F' and p.workspace_id = 'W'`).map(x => x.detail)
    expect(plan.map(d => /^SEARCH (\w)/.exec(d)?.[1]).join('')).toBe('rsvp')
    expect(plan.at(-1)).toMatch(/[( ]id=\?/)
  })
})

test('a page icon that shows part of a picture keeps its file', async () => {
  const { db, sqlite, bucket } = setup()
  const up = async (n: string) => (await uploadFile(db, bucket, 'W', new TextEncoder().encode(n).buffer as ArrayBuffer, n, 'image/png')).id
  const icon = await up('icon.png'), loose = await up('loose.png')
  sqlite.exec(`insert into user (id, name, email, email_verified, created_at, updated_at) values ('U', 'u', 'u@x', 1, 0, 0)`)
  await createPage(db, { userId: 'U', workspaceId: 'W', parentId: null, kind: 'page', title: 'p', props: { [SYS.icon]: `upload:${icon}.png#xywh=percent:10,20.5,30,40` } })
  sqlite.exec('update file set created_at = 0')
  await sweep(db)
  expect((await listOrphans(db, 'W')).map(f => f.id)).toEqual([loose])
  expect((await fileUsage(db, 'W', icon)).pages).toHaveLength(1)
})

test("a workspace's icon is in use: the sweep, the lists and deleting all leave it", async () => {
  const { db, sqlite, bucket, objects } = setup()
  const up = async (n: string) => (await uploadFile(db, bucket, 'W', new TextEncoder().encode(n).buffer as ArrayBuffer, n, 'image/png')).id
  const icon = await up('icon.png'), loose = await up('loose.png')
  sqlite.exec(`update file set created_at = 0; update workspace set icon = 'upload:${icon}.png' where id = 'W'`)
  await sweep(db)
  expect((await listOrphans(db, 'W')).map(f => f.id)).toEqual([loose])
  expect((await listFiles(db, 'W', { kind: 'unused' })).files.map(f => f.id)).toEqual([loose])

  // Marked while it was no icon yet.
  sqlite.exec(`update file set orphan_since = 1`)
  expect((await listFiles(db, 'W', { kind: 'orphan' })).files.map(f => f.id)).toEqual([loose])
  expect(await deleteOrphans(db, bucket, 'W', [icon, loose])).toEqual([loose])
  await expect(deleteFile(db, bucket, 'W', icon, true)).rejects.toThrow('图标')
  expect(objects.size).toBe(1)
  await sweep(db)
  expect(sqlite.query('select orphan_since o from file').all()).toEqual([{ o: null }])
})
