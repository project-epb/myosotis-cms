import { Database } from 'bun:sqlite'
import { expect, mock, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import type { DB } from '../src/server/db'
import { criteriaOf } from '../src/server/core/cms'
import { queryRows } from '../src/server/core/collections'
import { imageCount, parseMd } from '../src/shared/markdown'
import type { CollectionSchema, ViewFilter } from '../src/shared/model'

mock.module('virtual:myo-site-script', () => ({ default: '' }))
const { filtersIn, viewOut } = await import('../src/server/mcp')

test('pictures count once each, uploaded or not', () => {
  const A = '01KX0000000000000000000AAA', B = '01KX0000000000000000000BBB'
  expect(imageCount(parseMd(`![](upload:${A}.png) ![again](upload:${A}){width=40%}\n\n:::gallery\n![](upload:${B}.jpg)\n![](https://x.test/a.png)\n![](https://x.test/a.png)\n:::\n\n[file](upload:${B}.zip) ::video{src=upload:${A}}`))).toBe(3)
  expect(imageCount(parseMd('no pictures, `![](https://x.test/a.png)`'))).toBe(0)
})

test('the number of pictures filters and sorts like a number', async () => {
  const sqlite = new Database(':memory:')
  for (const f of readdirSync('migrations').filter(f => f.endsWith('.sql')).sort()) sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'))
  const add = (id: string, n: number) => sqlite.query(`insert into page (id, parent_id, kind, workspace_id, sort_key, created_at, updated_at, image_count) values (?, 'C', 'page', 'W', ?, 0, 0, ?)`).run(id, id, n)
  add('a', 9); add('b', 158); add('c', 0); add('d', 10)
  const ids = async (op?: ViewFilter['op'], value?: unknown) => (await queryRows(drizzle(sqlite) as unknown as DB, 'C', { properties: [] }, {
    filters: op ? [{ property: 'sys.images', op, value }] : [], sorts: [{ property: 'sys.images', direction: 'desc' }],
  })).rows.map(r => r.id).join('')
  expect(await ids()).toBe('bdac')
  expect(await ids('gt', '9')).toBe('bd')
  expect(await ids('lt', 9)).toBe('c')
  expect(await ids('is', [0, 158])).toBe('bc')
  expect(await ids('is_not', 0)).toBe('bda')
})

test('system fields go by their API names, and columns that no longer exist are left out', () => {
  const schema: CollectionSchema = { properties: [{ id: 'p_1', name: '作者', type: 'text' }] }
  const view = { id: 'v', name: '表格', type: 'table' as const, sorts: [], filters: filtersIn(schema, [{ property: 'images', op: 'gt', value: 3 }]), columns: ['sys.images', 'p_1', 'p_gone', 'sys.created'] }
  expect(view.filters).toEqual([{ property: 'sys.images', op: 'gt', value: 3 }])
  expect(viewOut(schema, view)).toMatchObject({ columns: ['images', '作者', 'created'], filters: [{ property: 'images', op: 'gt', value: 3 }] })
  expect(() => filtersIn(schema, [{ property: 'created', op: 'is', value: 'x' }])).toThrow('Unknown property')
  expect(criteriaOf(schema, { where: [['images', 'gt', 3]], sort: [['images', 'desc']] })).toEqual({ filters: [{ property: 'sys.images', op: 'gt', value: 3 }], sorts: [{ property: 'sys.images', direction: 'desc' }] })
})
