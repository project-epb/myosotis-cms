import { Database } from 'bun:sqlite'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { afterAll, beforeEach, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import type { DB } from '../src/server/db'
import { bumpSharedEpoch, cached, type Scope } from '../src/server/cache'
import { noteFace } from '../src/server/core/files'
import { composedTree } from '../src/server/core/compose'
import { createPage, loadPage, movePage, savePage } from '../src/server/core/pages'
import { releaseAlias, setAlias } from '../src/server/core/workspaces'
import { readerFor } from '../src/server/core/access'
import { SYS } from '../src/shared/model'

let db: DB, sqlite: Database, blog: string, note: string
const g = globalThis as unknown as { caches?: unknown }, before = g.caches
afterAll(() => { g.caches = before })

beforeEach(async () => {
  sqlite = new Database(':memory:')
  for (const f of readdirSync('migrations').filter(f => f.endsWith('.sql')).sort()) sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db = drizzle(sqlite) as unknown as DB
  ;(db as unknown as { batch: unknown }).batch = async (qs: PromiseLike<unknown>[]) => { const out = []; for (const q of qs) out.push(await q); return out }
  sqlite.exec(`insert into workspace (id, name, created_at) values ('BLOG', 'b', 0), ('NOTES', 'n', 0)`)
  const store = new Map<string, Response>()
  g.caches = { default: { match: async (r: Request) => store.get(r.url)?.clone(), put: async (r: Request, res: Response) => { store.set(r.url, res) } } }
  blog = await createPage(db, { userId: 'ME', workspaceId: 'BLOG', parentId: null, kind: 'page', title: 'post', props: { [SYS.public]: true } })
  note = await createPage(db, { userId: 'ME', workspaceId: 'NOTES', parentId: null, kind: 'page', title: 'note', props: { [SYS.public]: true } })
})

/** Whether an answer about `scope` had to be made again. */
async function made(scope: Scope) {
  let built = false
  await cached(db, 'https://x', scope, ['one'], async () => { built = true; return new Response('body') })
  return built
}
const edit = async (id: string) => savePage(db, id, { userId: 'ME', base: (await loadPage(db, id)).shas as Record<string, string>, slots: { props: { [SYS.title]: `changed ${Math.random()}`, [SYS.public]: true } } })

test('an edit lets go of its own workspace and no other', async () => {
  expect([await made({ page: blog }), await made({ page: note })]).toEqual([true, true])
  await edit(note)
  expect([await made({ page: blog }), await made({ page: note })]).toEqual([false, true])
  await bumpSharedEpoch(db)
  expect([await made({ page: blog }), await made({ page: note })]).toEqual([true, true])
})

test('an ETag outlives edits elsewhere', async () => {
  const ask = (etag?: string) => cached(db, 'https://x', { page: blog }, ['one'], async () => new Response('body'), etag)
  const etag = (await ask()).headers.get('etag')!
  await edit(note)
  expect((await ask(etag)).status).toBe(304)
  await edit(blog)
  expect((await ask(etag)).status).toBe(200)
})

test('a page that moves to another workspace changes both', async () => {
  await Promise.all([made({ space: 'BLOG' }), made({ space: 'NOTES' })])
  await movePage(db, note, { parentId: null, workspaceId: 'BLOG' }, { userId: 'ME' })
  expect([await made({ space: 'BLOG' }), await made({ space: 'NOTES' })]).toEqual([true, true])
})

test('an alias that passes to another workspace does not bring the old answers', async () => {
  await setAlias(db, 'BLOG', 'first')
  await made({ space: 'first' })
  await releaseAlias(db, 'BLOG')
  await setAlias(db, 'NOTES', 'first')
  // Whatever the two have counted so far.
  sqlite.exec(`update meta set value = 7`)
  await made({ space: 'BLOG' })
  expect(await made({ space: 'first' })).toBe(true)
})

test('a file in both workspaces changes both', async () => {
  sqlite.exec(`insert into file (id, r2_key, sha256, size, mime, name, created_at) values ('F', 'k', 's', 1, 'image/png', 'f', 0);
    insert into file_workspace (file_id, workspace_id) values ('F', 'BLOG'), ('F', 'NOTES')`)
  await Promise.all([made({ page: blog }), made({ page: note })])
  await noteFace(db, 'NOTES', 'F', [0.1, 0.1, 0.2, 0.2])
  expect([await made({ page: blog }), await made({ page: note })]).toEqual([true, true])
})

// The epochs may be apart only because of this.
test('a page cannot include one of another workspace', async () => {
  const include = async (into: string) => JSON.stringify(await composedTree(db, await readerFor(db, { kind: 'anon' }, into), into === 'BLOG' ? blog : note, `::include{#${note2}}`))
  const note2 = await createPage(db, { userId: 'ME', workspaceId: 'NOTES', parentId: null, kind: 'page', title: 'part', main: 'the words', props: { [SYS.public]: true } })
  expect(await include('NOTES')).toContain('the words')
  expect(await include('BLOG')).not.toContain('the words')
})
