import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import { contentBytes } from '../src/server/core/stats'
import { STATS_DAYS, dayNumber, summarizeEdits, type EditGroup } from '../src/shared/stats'

const at = (iso: string) => Date.parse(iso)
const group = (source: string, n: number, day: number | null = null, userId = 'U', name: string | null = '小鱼'): EditGroup => ({ source, userId, name, day, n })

test('a day starts at the reader\'s midnight, on either side of Greenwich', () => {
  const day = (iso: string, offset: number) => dayNumber(at(iso), offset) - dayNumber(at('2026-12-26T00:00:00Z'), 0)
  expect(day('2026-12-25T15:59:59Z', -480)).toBe(-1)
  expect(day('2026-12-25T16:00:00Z', -480)).toBe(0)
  expect(day('2026-12-26T04:59:59Z', 300)).toBe(-1)
  expect(day('2026-12-26T05:00:00Z', 300)).toBe(0)
})

test('days without edits stay in the row, and edits before it only count towards the totals', () => {
  const today = dayNumber(at('2026-12-26T00:00:00Z'), 0)
  const r = summarizeEdits([group('web', 2, today), group('agent:脚本', 3, today - STATS_DAYS + 1), group('web', 5)], today)
  expect(r.days).toHaveLength(STATS_DAYS)
  expect(r.days[0]).toEqual({ date: '2026-11-27', web: 0, bot: 3 })
  expect(r.days.at(-1)).toEqual({ date: '2026-12-26', web: 2, bot: 0 })
  expect(r.days.slice(1, -1).every(d => !d.web && !d.bot)).toBe(true)
  expect(r.edits).toBe(10)
})

test('rollbacks are the person\'s, imports and conversions the system\'s and not in the chart', () => {
  const today = 20000
  const r = summarizeEdits([
    group('web', 1, today), group('rollback', 1, today), group('web', 1, today, 'V'),
    group('agent:脚本', 2, today), group('agent:脚本', 2, today, 'V'), group('import', 9, today), group('schema', 1, today),
  ], today)
  expect(r.editors).toEqual([
    { kind: 'system', name: null, edits: 10 }, { kind: 'bot', name: '脚本', edits: 4 },
    { kind: 'person', name: '小鱼', edits: 2 }, { kind: 'person', name: '小鱼', edits: 1 },
  ])
  expect(r.days.at(-1)).toMatchObject({ web: 3, bot: 4 })
})

test('a content counts once, in bytes, where it is needed most', () => {
  const dir = new URL('../migrations/', import.meta.url)
  const db = new Database(':memory:')
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(f, dir), 'utf8'))
  /** Versions oldest first, each a list of contents; the last is the current one. */
  const page = (id: string, ws: string, deleted: number | null, versions: string[][]) => {
    db.query(`insert into page (id, kind, workspace_id, sort_key, latest_rev_id, created_at, updated_at, deleted_at) values (?, 'page', ?, '', ?, 0, 0, ?)`).run(id, ws, `${id}${versions.length - 1}`, deleted)
    versions.forEach((bodies, v) => {
      db.query(`insert into revision (id, page_id, user_id, created_at, updated_at) values (?, ?, 'U', 0, 0)`).run(`${id}${v}`, id)
      bodies.forEach((b, i) => {
        db.query(`insert or ignore into content (sha1, size, body, created_at) values (?, ?, ?, 0)`).run(b, b.length, b)
        db.query(`insert into slot (rev_id, role, content_sha1) values (?, ?, ?)`).run(`${id}${v}`, String(i), b)
      })
    })
  }
  page('A', 'W', null, [['旧'], ['现在', 'props'], ['现在', 'props']])
  page('B', 'W', null, [['现在']])
  page('T', 'W', 1, [['旧'], ['现在'], ['trashed']])
  page('X', 'other', null, [['elsewhere']])
  const { sql, params } = new SQLiteSyncDialect().sqlToQuery(contentBytes('W'))
  expect(db.query(sql).all(...params as string[])).toEqual([{ place: 0, bytes: 11 }, { place: 1, bytes: 3 }, { place: 2, bytes: 7 }])
})
