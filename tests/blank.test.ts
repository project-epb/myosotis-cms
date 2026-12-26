import { Database } from 'bun:sqlite'
import { beforeEach, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import { isBlank } from '../src/server/core/blank'
import { encodeSlot, type Props } from '../src/shared/model'

const DIR = new URL('../migrations/', import.meta.url)
const MIGRATIONS = readdirSync(DIR).filter(f => f.endsWith('.sql')).sort().map(f => readFileSync(new URL(f, DIR), 'utf8'))
const { sql, params } = new SQLiteSyncDialect().sqlToQuery(isBlank)

let db: Database
const T0 = 1000
const run = (q: string, ...p: (string | number | null)[]) => db.query(q).run(...p)
const blank = (id = 'P') => !!db.query(`select id from page where id = ? and ${sql}`).get(id, ...params as string[])

/** A page as createPage leaves it; `edited` as a later save merged into the same revision. */
function page(id: string, o: { kind?: 'page' | 'collection', parent?: string, main?: string, props?: Props, schema?: unknown, source?: string, at?: number, edited?: number, title?: string } = {}) {
  const at = o.at ?? T0, rev = `rev-${id}`
  const slots: Record<string, string> = { main: o.main ?? '', props: encodeSlot('props', { 'sys.title': o.title ?? '', ...o.props }) }
  if (o.kind === 'collection') slots.schema = encodeSlot('schema', o.schema ?? { properties: [] })
  run(`insert into page (id, parent_id, kind, workspace_id, title, sort_key, latest_rev_id, created_at, updated_at) values (?, ?, ?, 'W', ?, ?, ?, ?, ?)`, id, o.parent ?? null, o.kind ?? 'page', o.title ?? '', id, rev, at, o.edited ?? at)
  run(`insert into revision (id, page_id, user_id, source, created_at, updated_at) values (?, ?, 'U', ?, ?, ?)`, rev, id, o.source ?? 'web', at, o.edited ?? at)
  for (const [role, body] of Object.entries(slots)) {
    run(`insert or ignore into content (sha1, size, body, created_at) values (?, ?, ?, ?)`, `sha:${body}`, body.length, body, at)
    run(`insert into slot (rev_id, role, content_sha1) values (?, ?, ?)`, rev, role, `sha:${body}`)
  }
  for (const [k, v] of Object.entries({ 'sys.title': '', ...o.props })) run(`insert into prop_value (page_id, property_id, value_json) values (?, ?, ?)`, id, k, JSON.stringify(v))
  run(`insert into log (id, workspace_id, page_id, title, action, user_id, at) values (?, 'W', ?, '', 'create', 'U', ?)`, rev, id, at)
}

beforeEach(() => {
  db = new Database(':memory:')
  for (const m of MIGRATIONS) db.exec(m)
})

test('a page, a canvas, a collection and a member with its view\'s values are blank as created', () => {
  page('P')
  page('canvas', { props: { 'sys.contentModel': 'canvas' } })
  page('col', { kind: 'collection' })
  page('member', { props: { status: 'todo' } })
  expect(['P', 'canvas', 'col', 'member'].map(blank)).toEqual([true, true, true, true])
})

test('content or settings from the start', () => {
  page('title', { title: 'x' })
  page('body', { main: 'x' })
  page('icon', { props: { 'sys.icon': '🌱' } })
  page('schema', { kind: 'collection', schema: { properties: [{ id: 'a', name: 'A', type: 'text' }] } })
  page('agent', { props: { status: 'todo' }, source: 'agent:x' })
  expect(['title', 'body', 'icon', 'schema', 'agent'].map(blank)).toEqual([false, false, false, false, false])
})

test('written and cleared again: merged into the first revision, or a revision of its own', () => {
  page('P', { edited: T0 + 5000 })
  expect(blank()).toBe(false)
  page('Q')
  run(`insert into revision (id, page_id, user_id, created_at, updated_at) values ('r2', 'Q', 'U', 1, 1)`)
  expect(blank('Q')).toBe(false)
})

test('a child, also one in the trash', () => {
  page('P')
  page('kid', { parent: 'P' })
  run(`update page set deleted_at = 5 where id = 'kid'`)
  expect(blank()).toBe(false)
})

test('named by another page: a link, a relation, a relation property\'s target, an embedded view', () => {
  for (const id of ['A', 'B', 'C', 'D']) page(`01${id}`, { kind: 'collection' })
  page('old', { main: 'nothing here', at: T0 - 500 })
  expect(blank('01A')).toBe(true)
  run(`insert into page_link (from_page, to_page) values ('x', '01A')`)
  run(`insert into relation (from_page, property_id, to_page) values ('x', 'p', '01B')`)
  run(`insert into view_owner (view_id, collection_id) values ('view-d', '01D')`)
  page('other', { kind: 'collection', at: T0 + 1, schema: { properties: [{ id: 'r', name: 'R', type: 'relation', target: '01C' }] } })
  page('embeds', { at: T0 + 1, main: '::view{#view-d}' })
  expect(['01A', '01B', '01C', '01D'].map(blank)).toEqual([false, false, false, false])
})

test('shared, granted, moved, or already in the trash', () => {
  for (const id of ['share', 'grant', 'move', 'trash', 'P']) page(id)
  run(`insert into share_link (token, page_id, created_at) values ('t', 'share', 1)`)
  run(`insert into page_grant (page_id, user_id, level) values ('grant', 'V', 1)`)
  run(`insert into log (id, workspace_id, page_id, title, action, user_id, at) values ('m', 'W', 'move', '', 'move', 'U', ?)`, T0 + 1)
  run(`update page set deleted_at = 5 where id = 'trash'`)
  expect(['share', 'grant', 'move', 'trash', 'P'].map(blank)).toEqual([false, false, false, false, true])
})
