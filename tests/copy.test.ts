import { Database } from 'bun:sqlite'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { beforeEach, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { ulid } from 'ulid'
import type { DB } from '../src/server/db'
import { approvalOf, approve } from '../src/server/core/code'
import { copyBatch, exportPages, planCopy, startCopy, undoCopy, type CopyTo } from '../src/server/core/copy'
import { importPages } from '../src/server/core/import'
import { createPage, loadPage, sha1 } from '../src/server/core/pages'
import { personReader } from '../src/server/core/access'
import { rewriteIds } from '../src/shared/copy'
import { asNew, filePath, groupTexts, readGroup } from '../src/shared/group-files'
import { SYS, type CollectionSchema, type Props, type ViewDef } from '../src/shared/model'

const SECRET = 'a secret of the tests'
let db: DB, sqlite: Database

beforeEach(() => {
  sqlite = new Database(':memory:')
  for (const f of readdirSync('migrations').filter(f => f.endsWith('.sql')).sort()) sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'))
  db = drizzle(sqlite) as unknown as DB
  // What the tests need of D1's own calls.
  const raw = db as unknown as { batch: unknown, all: unknown }
  raw.batch = async (qs: PromiseLike<unknown>[]) => { const out = []; for (const q of qs) out.push(await q); return out }
  sqlite.exec(`insert into workspace (id, name, created_at) values ('W', 'w', 0), ('X', 'x', 0);
    insert into workspace_member (workspace_id, user_id, role, created_at) values ('W', 'ME', 'owner', 0), ('X', 'ME', 'owner', 0), ('X', 'OTHER', 'owner', 0)`)
})

const add = (title: string, parentId: string | null, o: { main?: string, props?: Props, kind?: 'collection', schema?: CollectionSchema, views?: ViewDef[], id?: string } = {}) =>
  createPage(db, { userId: 'ME', workspaceId: 'W', parentId, kind: 'page', title, ...o })

async function copy(id: string, to: CopyTo, userId = 'ME') {
  const { ticket, root, pages, views } = await startCopy(db, SECRET, userId, id, to)
  for (let at = 0; at < pages.length;) at = (await copyBatch(db, SECRET, userId, { ticket, pages, views, at })).done
  const found = sqlite.query('with recursive d(id) as (select ? union all select p.id from page p join d on p.parent_id = d.id) select id from d').all(root) as { id: string }[]
  const out: Record<string, Awaited<ReturnType<typeof loadPage>>> = {}
  for (const { id } of found) { const p = await loadPage(db, id); out[p.page.title] = p }
  return { root, ticket, pages, views, out }
}

const view = (o: Partial<ViewDef> = {}): ViewDef => ({ id: ulid(), name: '全部', type: 'table', filters: [], sorts: [], columns: [], ...o })
const secret: CollectionSchema = { properties: [
  { id: 'p_kind', name: '种类', type: 'select', options: [{ id: 'o_a', name: '甲', color: 'gray' }, { id: 'o_b', name: '同名', color: 'red' }, { id: 'o_c', name: '同名', color: 'red' }] },
  { id: 'p_note', name: '备忘', type: 'text', internal: true },
  { id: 'p_rel', name: '同伴', type: 'relation' },
] }

/** A page with one of everything that can point at something. */
async function group() {
  const root = await add('根', null), css = await add('样式', root, { main: '.a{}', props: { [SYS.contentModel]: 'css' } })
  const v = view({ columns: ['p_kind', 'p_note'], filters: [{ property: 'p_note', op: 'not_empty' }] as ViewDef['filters'] })
  const col = await add('集合', root, { kind: 'collection', schema: secret, views: [v] })
  const a = await add('条目甲', col, { props: { p_kind: 'o_a', p_note: '不给别人看' } })
  const b = await add('条目乙', col, { props: { p_kind: 'o_c', p_rel: [a] } })
  const tsx = await add('组件', root, { main: `import X from 'myo:page/${a}'\nexport default () => <a href="/p/${b}">*/</a>\n`, props: { [SYS.contentModel]: 'tsx', [SYS.style]: css } })
  const deck = await add('幻灯片', root, { main: `---\ntheme: ${root}\n---\n\n# 一\n\n<!-- 台词 -->\n\n---\nhide: true\n---\n\n# 藏起来的\n`, props: { [SYS.contentModel]: 'slides' } })
  const text = await add('正文', root, { main: `\n${a}\n::view{#${v.id}}\n[外](/s/w/${a}) :page{#${b}}` })
  return { root, css, col, a, b, tsx, deck, text, v }
}

test('an id is replaced wherever it stands, except in an address of the public site', () => {
  const [a, b, c, d] = [ulid(), ulid(), ulid(), ulid()]
  const ids = new Map([[a, b], ['v_1x', c]])
  expect(rewriteIds({ x: `\n${a}\n/p/${a}?q "view:v_1x" #v_1x v_1xy x${a} ${d}`, y: [a, 1, null] }, ids)).toEqual({ x: `\n${b}\n/p/${b}?q "view:${c}" #${c} v_1xy x${a} ${d}`, y: [b, 1, null] })
  expect(rewriteIds(`/s/w/${a} https://x.test/s/w/${a}`, ids)).toBe(`/s/w/${a} https://x.test/s/w/${a}`)
})

test('a copy points at itself, and at nothing of the original', async () => {
  const g = await group()
  const { out } = await copy(g.root, { parentId: null, workspaceId: 'X' })
  expect(Object.keys(out).sort()).toEqual(['幻灯片', '条目乙', '条目甲', '样式', '根', '正文', '组件', '集合'].sort())
  const id = (title: string) => out[title].page.id
  for (const p of Object.values(out)) {
    expect(p.page.workspaceId).toBe('X')
    const text = JSON.stringify({ ...p.slots, props: { ...p.slots.props, [SYS.copiedFrom]: null } }).replaceAll(`/s/w/${g.a}`, '')
    for (const old of [g.root, g.css, g.col, g.a, g.b, g.tsx, g.deck, g.text, g.v.id]) expect(text).not.toContain(old)
  }
  expect(out['条目乙'].slots.props?.p_rel).toEqual([id('条目甲')])
  expect(out['组件'].slots.main).toContain(`myo:page/${id('条目甲')}`)
  expect(out['组件'].slots.props?.[SYS.style]).toBe(id('样式'))
  expect(out['正文'].slots.main).toContain(out['集合'].slots.views![0].id)
  expect(out['根'].slots.props?.[SYS.copiedFrom]).toEqual([g.root, (await loadPage(db, g.root)).revId])
})

test('a copy next to the original is named as one and never public', async () => {
  const p = await add('页', null, { props: { [SYS.public]: true, [SYS.slugs]: ['here'], [SYS.copyable]: true } })
  const beside = (await copy(p, { parentId: null, workspaceId: 'W' })).out['页 副本']
  expect(beside.page.isPublic).toBe(false)
  expect(Object.keys(beside.slots.props!).sort()).toEqual([SYS.title, SYS.copiedFrom].sort())
})

test('others copy what is public and may be copied, as visitors see it, and hear nothing of the rest', async () => {
  const g = await group()
  const save = (id: string, props: Props) => { for (const [k, v] of Object.entries(props)) sqlite.run('insert into prop_value (page_id, property_id, value_json) values (?, ?, ?)', [id, k, JSON.stringify(v)]) }
  await expect(planCopy(db, 'OTHER', g.root)).rejects.toThrow('页面不存在')
  sqlite.run('update page set is_public = 1')
  await expect(planCopy(db, 'OTHER', g.root)).rejects.toThrow('没有允许复制')
  save(g.root, { [SYS.copyable]: true })
  save(g.css, { [SYS.copyable]: false })
  sqlite.run('update page set is_public = 0 where id = ?', [g.text])
  const plan = await planCopy(db, 'OTHER', g.root)
  expect([plan.own, plan.pages.length, plan.skipped]).toEqual([false, 6, 1])
  expect(plan.outside.map(o => o.title)).toEqual(['样式'])
  const { out } = await copy(g.root, { parentId: null, workspaceId: 'X' }, 'OTHER')
  expect(out['正文']).toBeUndefined()
  expect(out['幻灯片'].slots.main).not.toMatch(/台词|藏起来的/)
  expect(out['集合'].slots.schema!.properties.map(p => p.id)).toEqual(['p_kind', 'p_rel'])
  expect(out['集合'].slots.views![0]).toMatchObject({ columns: ['p_kind'], filters: [] })
  expect(out['条目甲'].slots.props?.p_note).toBeUndefined()
  await expect(exportPages(db, 'OTHER', g.root, [g.root])).rejects.toThrow('只有工作区里的人可以导出')
  await expect(copy(g.root, { parentId: null, workspaceId: 'W' }, 'OTHER')).rejects.toThrow('只有工作区成员')
})

test('a component stays approved only among the pages of its own people', async () => {
  const code = 'export default () => null', props = { [SYS.contentModel]: 'tsx' }
  const seen = await add('看过', null, { main: code, props }), unseen = await add('没看过', null, { main: code, props })
  await approve(db, seen, await sha1(code), 'ME')
  const mine = (await copy(seen, { parentId: null, workspaceId: 'X' })).out['看过']
  expect((await approvalOf(db, mine.page.id))?.contentSha1).toBe(mine.shas.main!)
  expect(mine.slots.props?.[SYS.foreign]).toBeUndefined()
  expect(await approvalOf(db, (await copy(unseen, { parentId: null, workspaceId: 'X' })).root)).toBeNull()

  sqlite.run('update page set is_public = 1')
  sqlite.run('insert into prop_value (page_id, property_id, value_json) values (?, ?, ?)', [seen, SYS.copyable, 'true'])
  const theirs = (await copy(seen, { parentId: null, workspaceId: 'X' }, 'OTHER')).out['看过']
  expect(await approvalOf(db, theirs.page.id)).toBeNull()
  expect(theirs.slots.props?.[SYS.foreign]).toBe(true)
  // Copying it once more must not wash that off.
  expect((await copy(theirs.page.id, { parentId: null, workspaceId: 'X' }, 'OTHER')).out['看过 副本'].slots.props?.[SYS.foreign]).toBe(true)
})

test('a batch sent twice makes nothing twice, a changed list is refused, and undoing leaves nothing', async () => {
  const g = await group(), count = () => (sqlite.query('select count(*) n from page').get() as { n: number }).n
  const before = count(), done = await copy(g.root, { parentId: null, workspaceId: 'X' })
  const after = count()
  await copyBatch(db, SECRET, 'ME', { ticket: done.ticket, pages: done.pages, views: done.views, at: 0 })
  expect(count()).toBe(after)
  await expect(copyBatch(db, SECRET, 'ME', { ticket: done.ticket, pages: [...done.pages, ulid()], views: done.views, at: 0 })).rejects.toThrow('不一致')
  await expect(copyBatch(db, SECRET, 'OTHER', { ticket: done.ticket, pages: done.pages, views: done.views, at: 0 })).rejects.toThrow('过期')
  expect((await undoCopy(db, SECRET, { userId: 'ME' }, done.ticket)).removed).toBe(after - before)
  expect(count()).toBe(before)
})

test('an export read back is the same pages', async () => {
  const g = await group()
  await add('a/b: 重名', g.root, { main: '---\n看起来像设置\n---\n' }); await add('A/B: 重名', g.root)
  const plan = await planCopy(db, 'ME', g.root), { pages } = await exportPages(db, 'ME', g.root, plan.pages)
  const file = { id: ulid(), name: '图 1.png', mime: 'image/png' }
  const files = new Map([...groupTexts(pages, [file])].map(([k, v]) => [`外层/${k}`, new TextEncoder().encode(v)]))
  files.set(`外层/${filePath(file)}`, new Uint8Array([1]))
  const back = readGroup(files)
  const byId = (ps: typeof pages) => [...ps].sort((a, b) => a.id < b.id ? -1 : 1)
  expect(byId(back.pages)).toEqual(byId(pages))
  expect(back.files).toEqual([{ ...file, path: `外层/${filePath(file)}` }])
})

test('an import makes new pages, and its components wait whatever the zip says', async () => {
  const g = await group()
  const plan = await planCopy(db, 'ME', g.root), { pages } = await exportPages(db, 'ME', g.root, plan.pages)
  const made = asNew(pages, new Map(), ulid)
  const tsx = made.find(p => p.title === '组件')!
  delete tsx.props[SYS.foreign]
  tsx.props[SYS.public] = true
  await importPages(db, personReader('X', 'ME', 'owner'), 'ME', 'X', { parentId: null, pages: made, fileIds: {} })
  const { slots, page } = await loadPage(db, tsx.id)
  expect(slots.props?.[SYS.foreign]).toBe(true)
  expect(page.isPublic).toBe(false)
  expect(slots.main).toContain(`myo:page/${made.find(p => p.title === '条目甲')!.id}`)
})
