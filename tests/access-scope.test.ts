import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { VIEW, accessWhere, type Reader } from '../src/server/core/access'

// The scope of a token connected to one page is checked in three ways, by what the query reads. They must agree:
// one that lets a page through shows a website pages it was not given.
test('however the scope is checked, a scoped token reaches its page and what is below it, nothing else', () => {
  const sqlite = new Database(':memory:'), db = drizzle(sqlite)
  sqlite.run('create table page (id text primary key, parent_id text, workspace_id text, is_public integer, member_access integer)')
  const parentOf = new Map<string, string | null>()
  for (let i = 0; i < 60; i++) {
    const parent = i < 3 ? null : `p${(i * 7919) % i}`
    parentOf.set(`p${i}`, parent)
    sqlite.run('insert into page values (?, ?, ?, 1, 0)', [`p${i}`, parent, 'w'])
  }
  const below = (id: string | null, root: string): boolean => id !== null && (id === root || below(parentOf.get(id)!, root))
  const ids = (where: ReturnType<typeof sql>) => db.all<{ id: string }>(sql`select id from page where ${where}`).map(r => r.id).sort()

  for (const scope of parentOf.keys()) {
    const r: Reader = { workspaceId: 'w', userId: null, role: null, cap: VIEW, personal: false, publicOnly: true, scopePageId: scope }
    const inside = [...parentOf.keys()].filter(id => below(id, scope)).sort()
    expect(ids(accessWhere(r, VIEW))).toEqual(inside)
    expect(ids(accessWhere(r, VIEW, 'page', true))).toEqual(inside)
    for (const parent of parentOf.keys())
      expect(ids(sql`parent_id = ${parent} and ${accessWhere(r, VIEW, 'page', { childrenOf: parent })}`)).toEqual(inside.filter(id => parentOf.get(id) === parent))
  }
})
