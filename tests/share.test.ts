import { Database } from 'bun:sqlite'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { afterEach, beforeEach, expect, mock, setSystemTime, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import type { DB } from '../src/server/db'
import * as t from '../src/server/db/schema'
import { cached } from '../src/server/cache'
import { cmsCollection } from '../src/server/core/cms'
import { HttpError, createPage } from '../src/server/core/pages'
import { listShares, openShare, shareScope, sweepShares } from '../src/server/core/share'
import { personReader } from '../src/server/core/access'
import { SYS, type CollectionSchema, type Props, type ViewDef } from '../src/shared/model'

mock.module('virtual:myo-site-script', () => ({ default: '' }))
const { renderSharedPage } = await import('../src/server/site')

let db: DB
const assets = { fetch: async () => new Response('') } as unknown as Fetcher
beforeEach(async () => {
  const sqlite = new Database(':memory:')
  for (const f of readdirSync('migrations').filter(f => f.endsWith('.sql')).sort()) sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db = drizzle(sqlite) as unknown as DB
  ;(db as unknown as { batch: unknown }).batch = async (qs: PromiseLike<unknown>[]) => { const out = []; for (const q of qs) out.push(await q); return out }
  sqlite.exec(`insert into workspace (id, name, created_at) values ('W', 'w', 0);
    insert into workspace_member (workspace_id, user_id, role, created_at) values ('W', 'ME', 'owner', 0), ('W', 'OTHER', 'member', 0)`)
})

afterEach(() => { setSystemTime() })

const add = async (title: string, o: { parent?: string, body?: string, props?: Props, kind?: 'page' | 'collection', by?: string, schema?: CollectionSchema, views?: ViewDef[] } = {}) => {
  const { parent, body, by, kind, ...rest } = o
  return createPage(db, { userId: by ?? 'ME', workspaceId: 'W', parentId: parent ?? null, kind: kind ?? 'page', title, main: body, ...rest })
}
const link = async (pageId: string, reach: { contents?: boolean, subpages?: boolean, by?: string | null } = {}) => {
  const token = `t${Math.random()}`
  await db.insert(t.shareLink).values({ token, pageId, createdAt: 0, contents: reach.contents ?? true, subpages: reach.subpages ?? true, grantedBy: reach.by === undefined ? 'ME' : reach.by })
  return token
}
const open = (token: string, page?: string) => renderSharedPage(db, assets, new URL(`https://cms.test/share/${token}${page ? `/${page}` : ''}`), token, page)
  .then(async r => ({ status: r.status, to: r.headers.get('location'), html: await r.text() }), e => { if (!(e instanceof HttpError)) throw e; return { status: e.status, to: null, html: '' } })
const schema: CollectionSchema = { properties: [{ id: 'p1', name: 'Note', type: 'text' }] }
const views = [{ id: 'VIEWOFROWS', name: 'All', type: 'table', columns: ['p1'], filters: [], sorts: [] }] as ViewDef[]

test('a deck is shown with its private theme and what it includes', async () => {
  const theme = await add('theme')
  await add('fancy', { parent: theme, body: 'FANCY LAYOUT\n\n::slot' })
  await add('look', { parent: theme, body: '.slide{color:rebeccapurple}', props: { [SYS.contentModel]: 'css' } })
  const deep = await add('deep', { body: 'DEEP TEXT' })
  const part = await add('part', { body: `PART TEXT\n\n::include{#${deep}}` })
  const secret = await add('secret', { body: 'HIDDEN TEXT' })
  const deck = await add('deck', { props: { [SYS.contentModel]: 'slides' }, body: `---\ntheme: ${theme}\nlayout: fancy\n---\n\n::include{#${part}}\n\n---\nhide: true\n---\n\n::include{#${secret}}\n` })
  const { html } = await open(await link(deck))
  for (const s of ['FANCY LAYOUT', 'rebeccapurple', 'PART TEXT', 'DEEP TEXT']) expect(html).toContain(s)
  const off = await open(await link(deck, { contents: false }))
  for (const s of ['FANCY LAYOUT', 'rebeccapurple', 'PART TEXT']) expect(off.html).not.toContain(s)

  const token = await link(deck), share = (await openShare(db, token))!
  expect(await Promise.all([part, deep, secret].map(id => share.covers(id, 'code')))).toEqual([true, true, false])
  // Shown on the page, but no page of its own.
  expect((await open(token, part)).status).toBe(404)
})

test('a collection shows its rows, and opens them only with its subpages', async () => {
  const col = await add('col', { kind: 'collection', schema, views })
  const row = await add('ROW ONE', { parent: col, body: 'ROW BODY', props: { p1: 'NOTE ONE' } })
  const under = await add('under', { parent: row, body: 'UNDER BODY' })
  const closed = await add('CLOSED ROW', { parent: col, props: { [SYS.public]: false } })
  const below = await add('below closed', { parent: closed })

  const both = await link(col), whole = await open(both)
  expect(whole.html).toContain('ROW ONE')
  expect(whole.html).toContain('NOTE ONE')
  expect(whole.html).toContain(`href="/share/${both}/${row}"`)
  expect(whole.html).not.toContain('CLOSED ROW')
  expect((await open(both, row)).html).toContain('ROW BODY')
  expect((await open(both, under)).html).toContain('UNDER BODY')
  expect([(await open(both, closed)).status, (await open(both, below)).status]).toEqual([404, 404])

  const rows = await link(col, { subpages: false }), listed = await open(rows)
  expect(listed.html).toContain('NOTE ONE')
  expect(listed.html).not.toContain(row)
  expect((await open(rows, row)).status).toBe(404)
  expect(await (await openShare(db, rows))!.covers(row, 'code')).toBe(false)

  expect(await shareScope(db, personReader('W', 'ME', 'owner'), col)).toMatchObject({ subpages: 2, closed: 1 })
})

test('an embedded view shows its rows but cannot be queried; what a component names can', async () => {
  const seen = await add('seen', { kind: 'collection', schema, views }), asked = await add('asked', { kind: 'collection', schema })
  await add('SEEN ROW', { parent: seen })
  await add('ASKED ROW', { parent: asked })
  const code = await add('code', { props: { [SYS.contentModel]: 'tsx' }, body: `import { query } from 'myo:query'\nquery('${asked}')` })
  const page = await add('page', { body: `::view{#VIEWOFROWS}\n\n::include{#${code}}\n\n:page{#${seen}}` })
  const token = await link(page)
  expect((await open(token)).html).toContain('SEEN ROW')
  const share = (await openShare(db, token))!
  expect([await share.covers(seen, 'query'), await share.covers(asked, 'query')]).toEqual([false, true])
  expect((await cmsCollection(db, share.reader, asked, '', undefined, { limit: 9, offset: 0 })).pages.map(p => p.title)).toEqual(['ASKED ROW'])
})

test('a link reaches no further than the person it stands for', async () => {
  const theirs = await add('theirs', { body: 'THEIR SECRET', by: 'OTHER', props: { [SYS.access]: 'none' } })
  const mine = await add('mine', { body: `::include{#${theirs}}` })
  await add('child', { parent: mine })
  expect((await open(await link(mine))).html).not.toContain('THEIR SECRET')
  expect((await open(await link(mine, { by: 'OTHER' }))).html).toContain('THEIR SECRET')
  // Someone who left the workspace, and a link from before anyone was recorded.
  for (const by of ['GONE', null]) {
    const r = await open(await link(mine, { by }))
    expect([r.status, r.html.includes('THEIR SECRET'), r.html.includes('child')]).toEqual([200, false, false])
  }
})

test('a public page outside the link is sent to the site, any other is not there', async () => {
  const root = await add('root'), pub = await add('pub', { props: { [SYS.public]: true } }), priv = await add('priv')
  const token = await link(root)
  expect(await open(token, pub)).toMatchObject({ status: 302 })
  expect((await open(token, pub)).to).toContain('/s/W')
  expect(await open(token, root)).toMatchObject({ status: 302, to: `https://cms.test/share/${token}` })
  expect((await open(token, priv)).status).toBe(404)
})

test('an expired link is gone, its cached page too', async () => {
  const token = await link(await add('root', { body: 'ROOT BODY' }))
  const g = globalThis as unknown as { caches?: unknown }, before = g.caches, store = new Map<string, Response>()
  g.caches = { default: { match: async (r: Request) => store.get(r.url)?.clone(), put: async (r: Request, res: Response) => { store.set(r.url, res) } } }
  try {
    const now = Date.now()
    await db.update(t.shareLink).set({ expiresAt: now + 1000 })
    const ask = () => cached(db, 'https://cms.test', { share: token }, ['share', token], () => renderSharedPage(db, assets, new URL(`https://cms.test/share/${token}`), token, undefined)).then(r => r.status, e => e.status as number)
    expect(await ask()).toBe(200)
    expect(store.size).toBe(1)
    await sweepShares(db)
    expect(await ask()).toBe(200)
    setSystemTime(now + 1000)
    expect(await ask()).toBe(404)
    await sweepShares(db)
    expect(await db.select().from(t.shareLink)).toEqual([])
  } finally { g.caches = before }
})

test('the list of links holds those to pages the reader could share, newest first', async () => {
  const mine = await add('mine'), theirs = await add('theirs', { by: 'OTHER', props: { [SYS.access]: 'none' } })
  const a = await link(mine), b = await link(theirs), c = await link(mine), d = await link(mine)
  for (const [i, token] of [a, b, c, d].entries()) await db.update(t.shareLink).set({ createdAt: i, ...(token === d ? { expiresAt: 1 } : {}) }).where(eq(t.shareLink.token, token))
  const tokens = async (user: string, role: 'owner' | 'member') => (await listShares(db, personReader('W', user, role), 0)).links.map(l => l.token)
  expect(await tokens('ME', 'owner')).toEqual([c, a])
  expect(await tokens('OTHER', 'member')).toEqual([b])
})
