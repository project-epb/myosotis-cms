import { Database } from 'bun:sqlite'
import { beforeAll, expect, mock, test } from 'bun:test'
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
  return { prepare: (sql: string) => prepared(sql) } as unknown as D1Database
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
