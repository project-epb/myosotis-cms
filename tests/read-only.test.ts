import { describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { eq } from 'drizzle-orm'
import { getDb } from '@/server/db'
import * as t from '@/server/db/schema'
import { ReadOnlyError, WriteGuard, guardBucket, guardD1, isWrite } from '@/server/core/read-only'
import { parseReadOnly, readOnlyFromHeader, readOnlyToHeader } from '@/shared/read-only'

describe('READ_ONLY', () => {
  test('unset, blank and false are normal', () => {
    for (const v of [undefined, '', '  ', 'false']) expect(parseReadOnly(v)).toBeNull()
  })
  test('anything else freezes, with the value as the reason', () => {
    expect(parseReadOnly(' 正在迁移\n数据 ')).toEqual({ reason: '正在迁移 数据' })
    expect(parseReadOnly('true')).toEqual({ reason: '' })
  })
  test('the reason survives a header', () => {
    for (const reason of ['', '-x', '正在迁移：100%']) expect(readOnlyFromHeader(readOnlyToHeader({ reason }))).toEqual({ reason })
    expect(readOnlyFromHeader(null)).toBeNull()
  })
})

test('statements that may write are told from those that only read', () => {
  for (const q of ['select 1', '  SELECT "update" from x', '-- note\nselect 1', 'with a as (select 1) select * from a']) expect(isWrite(q)).toBe(false)
  for (const q of [
    'insert into a values (1)', 'UPDATE a set b = 1', 'delete from a', 'replace into a values (1)', 'drop table a', 'pragma user_version = 2',
    '/* select */ delete from a', 'with x as (select 1) insert into a select * from x', 'with x as (select 1) DELETE from a',
  ]) expect(isWrite(q)).toBe(true)
})

/** The part of D1 drizzle uses, over bun:sqlite. */
function d1(sqlite: Database) {
  const statement = (query: string, args: unknown[] = []): Record<string, unknown> => ({
    own: true,
    bind: (...a: unknown[]) => statement(query, a),
    all: async () => ({ results: sqlite.query(query).all(...args as []), success: true, meta: {} }),
    run: async () => ({ results: sqlite.query(query).all(...args as []), success: true, meta: {} }),
    raw: async () => sqlite.query(query).values(...args as []),
  })
  return { prepare: statement, batch: async (all: { all(): Promise<unknown> }[]) => {
    // D1 takes its own statements only.
    if (all.some(s => !('own' in s))) throw new TypeError('not a D1 statement')
    const out = []
    for (const s of all) out.push(await s.all())
    return out
  } } as unknown as D1Database
}

describe('the guarded bindings', () => {
  const setup = (READ_ONLY?: string) => {
    const sqlite = new Database(':memory:')
    sqlite.run('create table setting (key text primary key, value text not null)')
    sqlite.run(`insert into setting values ('name', '"x"')`)
    const guard = new WriteGuard({ READ_ONLY })
    return { db: getDb(guardD1(d1(sqlite), guard)), guard, rows: () => sqlite.query('select * from setting').all() }
  }
  const refusal = { status: 503, body: { code: 'read_only', reason: '搬家' } }

  test('read-only: reads work, no write reaches the database, a batch with one does not run at all', async () => {
    const { db, guard, rows } = setup('搬家'), before = rows()
    expect(await db.select().from(t.setting)).toHaveLength(1)
    expect(guard.refused).toBe(false)
    const cause = async (p: PromiseLike<unknown>) => { try { await p } catch (e) { return e instanceof ReadOnlyError ? e : (e as Error).cause } }
    expect(await cause(db.insert(t.setting).values({ key: 'a', value: '1' }))).toMatchObject(refusal)
    expect(await cause(db.update(t.setting).set({ value: '2' }).returning())).toMatchObject(refusal)
    expect(await cause(db.batch([db.select().from(t.setting), db.delete(t.setting).where(eq(t.setting.key, 'name'))]))).toMatchObject(refusal)
    expect(guard.refused).toBe(true)
    expect(rows()).toEqual(before)
  })
  test('normal: writes go through', async () => {
    const { db, rows } = setup()
    await db.insert(t.setting).values({ key: 'a', value: '1' })
    expect(rows()).toHaveLength(2)
  })
  test('R2 keeps reading and refuses the rest', async () => {
    const calls: string[] = []
    const bucket = new Proxy({}, { get: (_t, p) => async () => { calls.push(String(p)); return null } }) as R2Bucket
    const files = guardBucket(bucket, new WriteGuard({ READ_ONLY: '搬家' }))
    await files.get('a'); await files.head('a'); await files.list()
    for (const write of [() => files.put('a', 'b'), () => files.delete('a'), () => files.createMultipartUpload('a')]) expect(write()).rejects.toMatchObject(refusal)
    expect(calls).toEqual(['get', 'head', 'list'])
  })
})
