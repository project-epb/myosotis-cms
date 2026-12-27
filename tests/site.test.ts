import { Database } from 'bun:sqlite'
import { beforeAll, expect, mock, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { readdirSync, readFileSync } from 'node:fs'
import { getDb, type DB } from '../src/server/db'
import * as t from '../src/server/db/schema'
import { faviconUrl } from '../src/shared/favicon'
import { documentTitle } from '../src/shared/page-meta'

test('a page named like its site is not named twice', () => {
  expect(documentTitle('Myosotis', 'Myosotis')).toBe('Myosotis')
  expect(documentTitle('Myosotis ', 'Myosotis')).toBe('Myosotis')
  expect(documentTitle('角色', 'Myosotis')).toBe('角色 · Myosotis')
  expect(documentTitle('', 'Myosotis')).toBe('未命名 · Myosotis')
  expect(documentTitle('角色', '')).toBe('角色')
})

test('the tab shows the first icon that is set, an emoji too', () => {
  expect(faviconUrl(null, null)).toBe('/icon.svg')
  expect(faviconUrl(null, 'upload:A.png')).toBe('/files/A?w=320')
  expect(faviconUrl('upload:B', 'upload:A')).toBe('/files/B?w=320')
  expect(decodeURIComponent(faviconUrl('🌼', 'upload:A'))).toContain('>🌼</text>')
})

// ---- pages that are not there ----

mock.module('virtual:myo-site-script', () => ({ default: '' }))
const site = await import('../src/server/site')

/** As much of D1 as reading takes. */
function d1(sqlite: Database) {
  const prepared = (sql: string, args: never[] = []) => ({
    bind: (...a: never[]) => prepared(sql, a),
    all: async () => ({ results: sqlite.query(sql).all(...args) }),
    raw: async () => sqlite.query(sql).values(...args),
    run: async () => sqlite.query(sql).run(...args),
  })
  return { prepare: (sql: string) => prepared(sql), batch: (queries: ReturnType<typeof prepared>[]) => Promise.all(queries.map(q => q.all())) } as unknown as D1Database
}

let db: DB
const assets = { fetch: async () => new Response('') } as unknown as Fetcher
const url = new URL('https://cms.test/s/x')
beforeAll(async () => {
  const sqlite = new Database(':memory:')
  for (const f of readdirSync('migrations').filter(f => f.endsWith('.sql')).sort()) sqlite.run(readFileSync(`migrations/${f}`, 'utf8'))
  db = getDb(d1(sqlite))
  const page = { kind: 'page' as const, sortKey: 'a', createdAt: 0, updatedAt: 0 }
  await db.insert(t.workspace).values([{ id: 'W1', name: 'Open', alias: 'open', createdAt: 0 }, { id: 'W2', name: 'Secret', alias: 'closed', icon: '🔒', createdAt: 0 }])
  await db.insert(t.page).values([
    { ...page, id: 'HOME', workspaceId: 'W1', title: 'Home', isPublic: true },
    { ...page, id: 'PRIVATE', workspaceId: 'W1', title: 'Private', slug: 'now', isPublic: false },
    { ...page, id: 'INNER', workspaceId: 'W2', title: 'Inner', isPublic: false },
  ])
  await db.insert(t.pageSlug).values([{ workspaceId: 'W1', slug: 'now', pageId: 'PRIVATE', position: 0 }, { workspaceId: 'W1', slug: 'before', pageId: 'PRIVATE', position: 1 }])
})

test('a page that is not public answers like one that does not exist, whichever of its addresses is asked for', async () => {
  const answer = (seg: string) => site.renderSitePage(db, assets, url, 'open', seg).then(r => [r.status, r.headers.get('location')], e => [e.status, e.message])
  for (const seg of ['now', 'before', 'PRIVATE', 'INNER']) expect([seg, ...await answer(seg)]).toEqual([seg, ...await answer('nothing')])
  expect((await answer('nothing'))[0]).toBe(404)
})

test('a workspace with nothing public is not told from one that does not exist', async () => {
  const page = async (seg: string) => (await site.renderNotFound(db, assets, url, seg)).text()
  expect(await page('closed')).toBe(await page('nothing'))
  expect(await page('open')).toContain('Home')
})

test('every other address of a public page leads to its one address, which does not redirect again', async () => {
  const page = { kind: 'page' as const, workspaceId: 'W1', sortKey: 'b', createdAt: 0, updatedAt: 0, isPublic: true }
  await db.insert(t.page).values([{ ...page, id: 'NAMED', title: 'Named', slug: '名字' }, { ...page, id: 'BARE', title: 'Bare' }])
  await db.insert(t.pageSlug).values([{ workspaceId: 'W1', slug: '名字', pageId: 'NAMED', position: 0 }, { workspaceId: 'W1', slug: 'old', pageId: 'NAMED', position: 1 }])
  await db.insert(t.content).values([{ sha1: 'P', size: 0, body: JSON.stringify({ 'sys.slugs': ['名字', 'old'] }), createdAt: 0 }])
  await db.insert(t.revision).values({ id: 'R', pageId: 'NAMED', userId: 'U', createdAt: 0, updatedAt: 0 })
  await db.insert(t.slot).values({ revId: 'R', role: 'props', contentSha1: 'P' })
  await db.update(t.page).set({ latestRevId: 'R' }).where(eq(t.page.id, 'NAMED'))
  const open = async (space: string, seg?: string) => {
    const r = await site.renderSitePage(db, assets, new URL('https://cms.test/x?page=2'), space, seg)
    return [r.status, r.headers.get('location') && decodeURIComponent(r.headers.get('location')!.replace('https://cms.test', ''))]
  }
  expect(await open('open', 'NAMED')).toEqual([302, '/s/open/名字?page=2'])
  expect(await open('open', 'old')).toEqual([301, '/s/open/名字?page=2'])
  expect(await open('open', 'HOME')).toEqual([302, '/s/open?page=2'])
  expect(await open('W1', 'BARE')).toEqual([302, '/s/open/BARE?page=2'])
  for (const seg of [undefined, '名字', 'BARE']) expect(await open('open', seg)).toEqual([200, null])
})
