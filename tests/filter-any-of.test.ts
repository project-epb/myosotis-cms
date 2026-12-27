import { Database } from 'bun:sqlite'
import { describe, expect, mock, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import type { DB } from '../src/server/db'
import { criteriaOf } from '../src/server/core/cms'
import { queryRows } from '../src/server/core/collections'
import type { CollectionSchema, PropType, ViewFilter } from '../src/shared/model'

mock.module('virtual:myo-site-script', () => ({ default: '' }))
const { filtersIn, viewOut } = await import('../src/server/mcp')

const options = [{ id: 'o1', name: '全年龄', color: 'gray' }, { id: 'o2', name: 'R-18', color: 'red' }, { id: 'o3', name: 'R-18G', color: 'brown' }]
const def = (id: string, name: string, type: PropType) => ({ id, name, type, ...(type === 'select' || type === 'multi_select' ? { options } : {}) })
const schema: CollectionSchema = { properties: [def('rate', '分级', 'select'), def('tags', '标签', 'multi_select'), def('note', '备注', 'text'), def('n', '数量', 'number'), def('done', '完成', 'checkbox')] }

const sqlite = new Database(':memory:')
for (const f of readdirSync('migrations').filter(f => f.endsWith('.sql')).sort()) sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'))
const db = drizzle(sqlite) as unknown as DB
/** value_text and value_num as saving a page writes them. */
const member = (id: string, title: string, values: Record<string, [json: unknown, text: string | null, num?: number]>) => {
  sqlite.query(`insert into page (id, parent_id, kind, workspace_id, title, sort_key, created_at, updated_at) values (?, 'C', 'page', 'W', ?, ?, 0, 0)`).run(id, title, id)
  for (const [prop, [json, text, num]] of Object.entries(values)) sqlite.query('insert into prop_value values (?, ?, ?, ?, ?)').run(id, prop, JSON.stringify(json), text, num ?? null)
}
member('a', '白猫', { rate: ['o1', '全年龄'], tags: [['o1', 'o2'], '全年龄 R-18'], note: ['Red apple', 'Red apple'], n: [1, '1', 1], done: [true, 'true'] })
member('b', '黑狗', { rate: ['o2', 'R-18'], tags: [['o3'], 'R-18G'], note: ['green', 'green'], n: [2, '2', 2] })
member('c', '花猫', { rate: ['o3', 'R-18G'], tags: [['o2'], 'R-18'], note: ['Blue', 'Blue'], n: [3, '3', 3] })
member('d', '', {})

const ids = async (...filters: ViewFilter[]) => (await queryRows(db, 'C', schema, { filters })).rows.map(r => r.id).join('')
const f = (property: string, op: ViewFilter['op'], value?: unknown): ViewFilter => ({ property, op, value })

describe('a filter with several values', () => {
  test('is: any of them', async () => {
    expect(await ids(f('rate', 'is', ['o2', 'o3']))).toBe('bc')
    expect(await ids(f('tags', 'is', ['o1', 'o3']))).toBe('ab')
    expect(await ids(f('note', 'is', ['green', 'Blue']))).toBe('bc')
    expect(await ids(f('sys.title', 'is', ['白猫', '黑狗']))).toBe('ab')
    expect(await ids(f('n', 'is', [1, '3', 'x']))).toBe('ac')
    expect(await ids(f('done', 'is', [true, false]))).toBe('abcd')
  })
  test('is_not: none of them, so a member without a value stays', async () => {
    expect(await ids(f('rate', 'is_not', ['o2', 'o3']))).toBe('ad')
    expect(await ids(f('tags', 'is_not', ['o1', 'o3']))).toBe('cd')
    expect(await ids(f('sys.title', 'is_not', ['白猫', '黑狗']))).toBe('cd')
  })
  test('contains: any of them, whatever the case', async () => {
    expect(await ids(f('note', 'contains', ['APPLE', 'blu']))).toBe('ac')
    expect(await ids(f('sys.title', 'contains', ['猫', '狗']))).toBe('abc')
    expect(await ids(f('tags', 'contains', ['全年龄', '18G']))).toBe('ab')
  })
  test('an empty string among them stands for no value, as it does alone', async () => {
    expect(await ids(f('rate', 'is', ['', 'o3']))).toBe('cd')
    expect(await ids(f('tags', 'is', ['', 'o3']))).toBe('bd')
    expect(await ids(f('n', 'is', ['', 2]))).toBe('bd')
    expect(await ids(f('rate', 'is_not', ['', 'o3']))).toBe('ab')
  })
  test('one value in a list is that value; an empty list does nothing', async () => {
    expect(await ids(f('rate', 'is', ['o2']))).toBe('b')
    for (const op of ['is', 'is_not', 'contains'] as const) expect(await ids(f('rate', op, []))).toBe('abcd')
  })
  test('filters still all have to hold', async () => {
    expect(await ids(f('rate', 'is', ['o2', 'o3']), f('sys.title', 'contains', ['猫', '鸟']))).toBe('c')
  })
  test('no more parameters than D1 binds, and an error past the limit', async () => {
    const many = Array.from({ length: 98 }, (_, i) => `x${i}`)
    let most = 0
    const counted = drizzle(sqlite, { logger: { logQuery: (_, params) => { most = Math.max(most, params.length) } } }) as unknown as DB
    const { rows } = await queryRows(counted, 'C', schema, { filters: ['rate', 'tags', 'note'].map(p => f(p, 'is', [...many, 'o2', 'green'])), limit: 100 })
    expect(rows).toEqual([])
    expect(most).toBeLessThan(100)
    await expect(ids(f('rate', 'is', [...many, 'a', 'b', 'c']))).rejects.toThrow('最多')
    await expect(ids(f('n', 'gt', [1, 2]))).rejects.toThrow('只能填一个值')
  })
})

describe('option names become ids', () => {
  test('in a component\'s query, each of them', () => {
    const of = (value: unknown, op = 'is') => criteriaOf(schema, { where: [['分级', op, value]], sort: [] }).filters[0].value
    expect(of(['R-18', 'R-18G'])).toEqual(['o2', 'o3'])
    expect(of(['R-18', '没有的'], 'is_not')).toEqual(['o2', '没有的'])
    expect(of('R-18')).toBe('o2')
    expect(of(['R-18'], 'contains')).toEqual(['R-18'])
  })
  test('in MCP, and back when a view is read', () => {
    const filters = filtersIn(schema, [{ property: '分级', op: 'is', value: ['R-18', 'R-18G'] }, { property: '标签', op: 'is_not', value: ['R-18', 'R-18'] }])
    expect(filters).toEqual([{ property: 'rate', op: 'is', value: ['o2', 'o3'] }, { property: 'tags', op: 'is_not', value: 'o2' }])
    const out = viewOut(schema, { id: 'v', name: '表格', type: 'table', filters, sorts: [], columns: [] })
    expect(out.filters.map(x => x.value)).toEqual([['R-18', 'R-18G'], 'R-18'])
  })
  test('MCP refuses unknown names, too many values, and lists where one value belongs', () => {
    expect(() => filtersIn(schema, [{ property: '分级', op: 'is', value: ['R-18', 'R-20'] }])).toThrow('no option "R-20"')
    expect(() => filtersIn(schema, [{ property: '备注', op: 'is', value: Array.from({ length: 101 }, (_, i) => `x${i}`) }])).toThrow('at most 100')
    expect(() => filtersIn(schema, [{ property: '数量', op: 'gt', value: [1, 2] }])).toThrow('one value')
  })
})
