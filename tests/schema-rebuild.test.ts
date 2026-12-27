import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import type { DB } from '../src/server/db'
import { createPage, loadPage, savePage } from '../src/server/core/pages'
import type { CollectionSchema } from '../src/shared/model'

const schema: CollectionSchema = { properties: [
  { id: 'p_kind', name: 'Kind', type: 'select', options: [{ id: 'o_a', name: 'Alpha', color: 'gray' }, { id: 'o_b', name: 'Beta', color: 'red' }] },
  { id: 'p_note', name: 'Note', type: 'text' },
] }

test('a schema change updates the members it concerns and leaves the others alone', async () => {
  const sqlite = new Database(':memory:')
  for (const f of readdirSync('migrations').filter(f => f.endsWith('.sql')).sort()) sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'))
  const db = drizzle(sqlite) as unknown as DB
  ;(db as unknown as { batch: unknown }).batch = async (qs: PromiseLike<unknown>[]) => { const out = []; for (const q of qs) out.push(await q); return out }
  sqlite.exec(`insert into workspace (id, name, created_at) values ('W', 'w', 0)`)
  const col = await createPage(db, { userId: 'U', parentId: null, workspaceId: 'W', kind: 'collection', title: 'c', schema })
  const add = async (title: string, props: Record<string, string>) => createPage(db, { userId: 'U', parentId: col, kind: 'page', title, props })
  const a = await add('a', { p_kind: 'o_a' }), b = await add('b', { p_kind: 'o_b', p_note: 'hi' }), none = await add('none', {})
  const change = async (next: CollectionSchema) => {
    // Marks on the title show who was rebuilt: materialize writes the real one back.
    sqlite.exec(`update page set title = 'stale' where parent_id = '${col}'`)
    const p = await loadPage(db, col)
    await savePage(db, col, { userId: 'U', base: p.shas, slots: { schema: next } })
    return [a, b, none].filter(id => (sqlite.query('select title from page where id = ?').get(id) as { title: string }).title !== 'stale')
  }
  const text = (id: string, prop: string) => (sqlite.query('select value_text v from prop_value where page_id = ? and property_id = ?').get(id, prop) as { v: string } | null)?.v

  const [kind, note] = schema.properties
  const wider = { properties: [kind, note, { id: 'p_num', name: 'Number', type: 'number' as const }] }
  expect(await change(wider)).toEqual([])
  expect(await change({ properties: [{ ...kind, name: 'Sort', options: [...kind.options!, { id: 'o_c', name: 'Gamma', color: 'blue' }] }, note] })).toEqual([])
  expect(await change({ properties: [{ ...kind, options: [{ ...kind.options![0], name: 'First' }, kind.options![1]] }, note] })).toEqual([a])
  expect(text(a, 'p_kind')).toBe('First')
  expect(await change({ properties: [kind] })).toEqual([a, b])
  expect(text(b, 'p_note')).toBeUndefined()
  // Restored: the member kept the value all along.
  expect(await change(schema)).toEqual([b])
  expect(text(b, 'p_note')).toBe('hi')
})
