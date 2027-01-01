import { Database } from 'bun:sqlite'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import type { DB } from '../src/server/db'
import { EDIT, FULL, NONE, VIEW, pageLevel, readerFor, type Actor } from '../src/server/core/access'

const sqlite = new Database(':memory:')
for (const f of readdirSync('migrations').filter(f => f.endsWith('.sql')).sort()) sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'))
const db = drizzle(sqlite) as unknown as DB
// Each workspace has a page members may edit, a private page of ME's, and a published one.
for (const w of ['A', 'B', 'C']) {
  sqlite.exec(`insert into workspace (id, name, created_at) values ('${w}', '${w}', 0);
    insert into workspace_member (workspace_id, user_id, role, created_at) values ('${w}', 'ME', 'owner', 0)`)
  for (const [kind, access, pub] of [['shared', EDIT, 0], ['private', NONE, 0], ['public', NONE, 1]] as const) {
    sqlite.run('insert into page (id, kind, workspace_id, title, member_access, is_public, sort_key, created_by, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, 0, 0)', [`${w}-${kind}`, 'page', w, kind, access, pub, 'a', 'ME'])
    sqlite.run('insert into page_access (page_id, user_id, level) values (?, ?, ?)', [`${w}-${kind}`, 'ME', FULL])
  }
}

const token = (o: Partial<Extract<Actor, { kind: 'token' }>>): Actor => ({ kind: 'token', userId: 'ME', workspaceIds: ['A', 'B'], cap: 'view', pageId: null, name: 't', ...o })
const levels = async (actor: Actor, w: string) => {
  const r = await readerFor(db, actor, w)
  return Promise.all(['shared', 'private', 'public'].map(k => pageLevel(db, r, `${w}-${k}`)))
}

test('a token goes by the level of the workspace it is in, and by its general one where none is set', async () => {
  const diary = token({ workspaceCaps: { A: 'edit' } })
  expect(await levels(diary, 'A')).toEqual([EDIT, NONE, VIEW])
  expect(await levels(diary, 'B')).toEqual([VIEW, NONE, VIEW])
})

test('full or public in one workspace does not carry over to another', async () => {
  expect(await levels(token({ workspaceCaps: { A: 'full' } }), 'A')).toEqual([FULL, FULL, FULL])
  expect(await levels(token({ workspaceCaps: { A: 'full' } }), 'B')).toEqual([VIEW, NONE, VIEW])
  expect(await levels(token({ cap: 'public', workspaceCaps: { A: 'edit' } }), 'A')).toEqual([EDIT, NONE, VIEW])
  expect(await levels(token({ cap: 'public', workspaceCaps: { A: 'edit' } }), 'B')).toEqual([NONE, NONE, VIEW])
})

test('a level for a workspace outside the scope opens nothing', async () => {
  expect(await levels(token({ workspaceCaps: { C: 'full' } }), 'C')).toEqual([NONE, NONE, VIEW])
})

test('tokens without levels of their own do what they did', async () => {
  for (const workspaceCaps of [null, undefined]) {
    expect(await levels(token({ cap: 'edit', workspaceCaps }), 'A')).toEqual([EDIT, NONE, VIEW])
    expect(await levels(token({ cap: 'full', workspaceIds: null, workspaceCaps }), 'C')).toEqual([FULL, FULL, FULL])
  }
})
