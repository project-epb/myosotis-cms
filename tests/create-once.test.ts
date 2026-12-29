import { Database } from 'bun:sqlite'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { beforeEach, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { ulid } from 'ulid'
import type { DB } from '../src/server/db'
import * as t from '../src/server/db/schema'
import { deletePage, loadPage, madeBefore, makePage, savePage, type CreateInput } from '../src/server/core/pages'
import { SYS } from '../src/shared/model'

// The same page sent again, because the first answer never arrived (spec: 2026-12-29-write-before-created, 1 and 2).

let db: DB, sqlite: Database

beforeEach(() => {
  sqlite = new Database(':memory:')
  for (const f of readdirSync('migrations').filter(f => f.endsWith('.sql')).sort()) sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db = drizzle(sqlite) as unknown as DB
  const raw = db as unknown as { batch: unknown }
  raw.batch = async (qs: PromiseLike<unknown>[]) => { const out = []; for (const q of qs) out.push(await q); return out }
  sqlite.exec(`insert into workspace (id, name, created_at) values ('W', 'w', 0)`)
})

const asked = (o: Partial<CreateInput> = {}) => ({ id: ulid(), userId: 'ME', workspaceId: 'W', parentId: null, kind: 'page' as const, title: '第一次的标题', ...o })
const pages = () => sqlite.query('select id from page').all()

test('a page not there yet has to be made', async () => {
  expect(await madeBefore(db, asked())).toBeNull()
})

test('sent again it is the same page, with the same answer', async () => {
  for (const o of [{}, { props: { [SYS.contentModel]: 'canvas' } }, { kind: 'collection' as const, views: [{ id: 'v_1', name: '表格', type: 'table' as const, filters: [], sorts: [], columns: [] }] }]) {
    const input = asked(o), made = await makePage(db, input)
    expect(await madeBefore(db, input)).toEqual(made)
  }
  expect(pages()).toHaveLength(3)
})

test('its hashes are not those of a change made elsewhere meanwhile, which would then be written over', async () => {
  const input = asked(), made = await makePage(db, input)
  const other = await savePage(db, input.id, { userId: 'ME', base: made.shas, slots: { props: { [SYS.title]: '另一台设备改的' } } })
  // Merged into the first version.
  expect(other.revId).toBe(made.revId)
  const again = await madeBefore(db, input)
  expect(again).toEqual(made)
  expect(savePage(db, input.id, { userId: 'ME', base: again!.shas, slots: { props: { [SYS.title]: '这里改的' } } })).rejects.toMatchObject({ status: 409 })
})

test('it counts as made although its parent is gone, and tells where it is now', async () => {
  const parent = await makePage(db, asked()), input = asked({ parentId: parent.id })
  await makePage(db, input)
  await deletePage(db, parent.id, { userId: 'ME' })
  expect(await madeBefore(db, input)).toMatchObject({ id: input.id, parentId: parent.id })
  await db.update(t.page).set({ parentId: null }).where(eq(t.page.id, input.id))
  expect(await madeBefore(db, input)).toMatchObject({ parentId: null, workspaceId: 'W' })
})

test('an id someone else used is refused', async () => {
  const input = asked()
  await makePage(db, { ...input, userId: 'OTHER' })
  expect(madeBefore(db, input)).rejects.toMatchObject({ status: 409, body: { code: 'id_taken' } })
})

test('cut off before its first version: left alone while it may still be written, made again after that', async () => {
  const input = asked()
  const row = (createdAt: number) => db.insert(t.page).values({ id: input.id, workspaceId: 'W', createdBy: 'ME', kind: 'page', title: '', sortKey: 'a', createdAt, updatedAt: createdAt })
  await row(Date.now())
  expect(madeBefore(db, input)).rejects.toMatchObject({ status: 503 })
  await db.delete(t.page)
  await row(Date.now() - 120_000)
  expect(await madeBefore(db, input)).toBeNull()
  await makePage(db, input)
  expect(pages()).toHaveLength(1)
  expect((await loadPage(db, input.id)).slots.props?.[SYS.title]).toBe('第一次的标题')
})
