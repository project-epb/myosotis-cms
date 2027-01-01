import { and, eq, inArray, sql, type SQL } from 'drizzle-orm'
import { chunk, type DB } from '../db'
import * as t from '../db/schema'
import { LEGACY_VISIBILITY_KEY, SYS, TOKEN_CAPS, type MemberRole, type TokenCap, type WorkspaceCaps } from '@/shared/model'

// Who may do what (spec: 2026-12-01-workspaces). A person's access to a page is the highest of:
// - the page's member default access, if they are an owner or member of its workspace;
// - their personal access (page_access: nearest grant, or full under a page they created);
// - view, if the page is public.
// A token acts for its creator, inside its scope (every workspace, some workspaces, or one page's subtree) and
// capped at its level. Connected to a page, it gets its creator's access inside that subtree (the creator shared
// the subtree with it, as with a Notion integration); otherwise a token below `full` counts as an ordinary member
// and a `full` token is its creator. Its level may differ by workspace. A `public` token reads published pages only. Outside its scope a token
// reads like an anonymous visitor.
// Levels are integers (none 0, view 1, edit 2, full 3) so reads filter in SQL.

export const NONE = 0, VIEW = 1, EDIT = 2, FULL = 3

export type Actor =
  | { kind: 'anon' }
  | { kind: 'user', userId: string }
  /** Scope: `pageId` (one subtree), else `workspaceIds`, else (both null) every workspace of its creator. */
  | { kind: 'token', userId: string, workspaceIds: string[] | null, cap: TokenCap, /** Levels that differ from `cap`, by workspace. */ workspaceCaps?: WorkspaceCaps | null, pageId: string | null, name: string }
type TokenActor = Extract<Actor, { kind: 'token' }>

/** An actor resolved against one workspace: everything a check needs, without further lookups. */
export interface Reader {
  workspaceId: string
  /** Null for anonymous readers and public-only tokens. */
  userId: string | null
  role: MemberRole | null
  /** Upper bound from a token; FULL for people. */
  cap: number
  /** Personal access counts (people, full tokens, tokens connected to a page); capped by `cap`. */
  personal: boolean
  /** Only public pages, read only. */
  publicOnly: boolean
  /** Token connected to a page: only its subtree. */
  scopePageId: string | null
  /** Holds a share link (core/share.ts): reads what it reaches besides public pages. */
  shared?: Shared
}

export interface Shared {
  /** The person the link stands for: `below` and `rowsOf` reach only what they have full access to. */
  by: Reader
  /** Pages readable as they are, whoever the link stands for. */
  ids: string[]
  /** The page everything below which is readable, or null. */
  below: string | null
  /** Collections whose members are readable as rows: when listed as its children, never by their own id. */
  rowsOf: string[]
}

export async function memberRole(db: DB, workspaceId: string, userId: string): Promise<MemberRole | null> {
  const [m] = await db.select({ role: t.workspaceMember.role }).from(t.workspaceMember)
    .where(and(eq(t.workspaceMember.workspaceId, workspaceId), eq(t.workspaceMember.userId, userId)))
  return m?.role ?? null
}

/** Whether a workspace is inside a token's scope; membership is checked separately. */
export async function tokenCovers(db: DB, a: TokenActor, workspaceId: string): Promise<boolean> {
  if (a.pageId) return await workspaceOf(db, a.pageId) === workspaceId
  return !a.workspaceIds || a.workspaceIds.includes(workspaceId)
}

/** Resolve an actor in a workspace. A token outside its scope reads public pages only. */
export async function readerFor(db: DB, actor: Actor, workspaceId: string): Promise<Reader> {
  const publicOnly: Reader = { workspaceId, userId: null, role: null, cap: VIEW, personal: false, publicOnly: true, scopePageId: null }
  if (actor.kind === 'anon') return publicOnly
  if (actor.kind === 'token') {
    if (!await tokenCovers(db, actor, workspaceId)) return publicOnly
    const scoped = { ...publicOnly, scopePageId: actor.pageId }
    const cap = actor.workspaceCaps?.[workspaceId] ?? actor.cap
    if (cap === 'public') return scoped
    const role = await memberRole(db, workspaceId, actor.userId)
    return { ...scoped, userId: actor.userId, role, cap: TOKEN_CAPS.indexOf(cap), personal: cap === 'full' || !!actor.pageId, publicOnly: false }
  }
  return personReader(workspaceId, actor.userId, await memberRole(db, workspaceId, actor.userId))
}

const isMember = (r: Reader) => r.role === 'owner' || r.role === 'member'

/** A page row's level for a reader, given that person's page_access level for it (0 when none). */
export function levelOf(r: Reader, page: { workspaceId: string, memberAccess: number, isPublic: boolean }, personal: number): number {
  if (page.workspaceId !== r.workspaceId) return NONE
  const pub = page.isPublic ? VIEW : NONE
  if (r.publicOnly) return pub
  const member = isMember(r) ? Math.min(page.memberAccess, r.cap) : NONE
  // Personal access needs some membership: a grant to someone outside the workspace gives nothing.
  const own = r.personal && r.role ? Math.min(personal, r.cap) : NONE
  return Math.max(pub, member, own)
}

/** Whether `pageId` is `rootId` or below it. */
export async function inSubtree(db: DB, pageId: string, rootId: string): Promise<boolean> {
  let cur: string | null = pageId
  for (let guard = 0; cur && guard < 100; guard++) {
    if (cur === rootId) return true
    const [p]: { parentId: string | null }[] = await db.select({ parentId: t.page.parentId }).from(t.page).where(eq(t.page.id, cur))
    cur = p?.parentId ?? null
  }
  return false
}

/** A reader's level on one page; NONE for missing pages. Trashed pages are judged like live ones. */
export async function pageLevel(db: DB, r: Reader, pageId: string): Promise<number> {
  const [p] = await db.select({ workspaceId: t.page.workspaceId, memberAccess: t.page.memberAccess, isPublic: t.page.isPublic }).from(t.page).where(eq(t.page.id, pageId))
  if (!p) return NONE
  if (r.scopePageId && !await inSubtree(db, pageId, r.scopePageId)) return NONE
  let personal = NONE
  if (r.userId && r.personal) {
    const [a] = await db.select({ level: t.pageAccess.level }).from(t.pageAccess).where(and(eq(t.pageAccess.pageId, pageId), eq(t.pageAccess.userId, r.userId)))
    personal = a?.level ?? NONE
  }
  return levelOf(r, p, personal)
}

/** A signed-in person's reader for a page's workspace and their level on the page, in one query; null for a missing page. */
export async function pageReader(db: DB, userId: string, pageId: string): Promise<{ reader: Reader, level: number } | null> {
  const [p] = await pageReaderQuery(db, userId, pageId)
  return p ? resolvePageReader(userId, p) : null
}
/** pageReader's query, for a batch; resolvePageReader turns its row into the answer. */
export const pageReaderQuery = (db: DB, userId: string, pageId: string) =>
  db.select({ workspaceId: t.page.workspaceId, memberAccess: t.page.memberAccess, isPublic: t.page.isPublic, role: t.workspaceMember.role, personal: t.pageAccess.level })
    .from(t.page)
    .leftJoin(t.workspaceMember, and(eq(t.workspaceMember.workspaceId, t.page.workspaceId), eq(t.workspaceMember.userId, userId)))
    .leftJoin(t.pageAccess, and(eq(t.pageAccess.pageId, t.page.id), eq(t.pageAccess.userId, userId)))
    .where(eq(t.page.id, pageId))
export function resolvePageReader(userId: string, p: Awaited<ReturnType<typeof pageReaderQuery>>[number]) {
  const reader = personReader(p.workspaceId, userId, p.role)
  return { reader, level: levelOf(reader, p, p.personal ?? NONE) }
}
export const personReader = (workspaceId: string, userId: string, role: MemberRole | null): Reader =>
  ({ workspaceId, userId, role, cap: FULL, personal: true, publicOnly: false, scopePageId: null })

/** The workspace a page lives in, or null when it does not exist. */
export async function workspaceOf(db: DB, pageId: string): Promise<string | null> {
  const [p] = await db.select({ workspaceId: t.page.workspaceId }).from(t.page).where(eq(t.page.id, pageId))
  return p?.workspaceId ?? null
}

/**
 * SQL condition: the page row aliased `alias` is in the reader's workspace (and scope) and the reader has at
 * least `need` on it. Callers add their own `deleted_at` condition.
 *
 * `narrowed`: the query already picks a few rows another way (a parent's children, a person's grants). SQLite has
 * no statistics here and otherwise prefers a workspace index, reading every page of the workspace; the unary plus
 * keeps the workspace condition out of its choice.
 *
 * It also decides how the scope is checked. For a scan of the workspace: against the whole subtree, read once. For a
 * few rows: upwards from each, a few rows per level. For the children of one page, give that page's id instead of
 * true: they share what is above them, so it is walked once, however many they are.
 */
export function accessWhere(r: Reader, need: number, alias = 'page', narrowed: boolean | { childrenOf: string } = false): SQL {
  const a = sql.raw(`"${alias}"`)
  const parts: SQL[] = []
  if (need <= VIEW) parts.push(sql`${a}.is_public = 1`)
  if (need <= VIEW && r.shared) {
    if (r.shared.ids.length) parts.push(sql`${a}.id in (select value from json_each(${JSON.stringify(r.shared.ids)}))`)
    const below = sharedBelow(r.shared, alias, narrowed)
    if (below) parts.push(below)
  }
  if (!r.publicOnly) {
    if (isMember(r) && r.cap >= need) parts.push(sql`${a}.member_access >= ${need}`)
    if (r.personal && r.role && r.userId && r.cap >= need) parts.push(sql`exists (select 1 from page_access pa where pa.page_id = ${a}.id and pa.user_id = ${r.userId} and pa.level >= ${need})`)
  }
  const reach = parts.length ? sql.join(parts, sql` or `) : sql`0`
  const under = (from: SQL) => sql`${r.scopePageId} in (with recursive up(id) as (select ${from} union select u.parent_id from page u join up on u.id = up.id where u.parent_id is not null) select id from up)`
  const scope = !r.scopePageId ? sql``
    : typeof narrowed === 'object' ? sql` and (${a}.id = ${r.scopePageId} or ${under(sql`${narrowed.childrenOf}`)})`
    : narrowed ? sql` and ${under(sql`${a}.id`)}`
    : sql` and ${a}.id in (with recursive sub(id) as (select ${r.scopePageId} union all select c.id from page c join sub on c.parent_id = sub.id) select id from sub)`
  return sql`(${sql.raw(narrowed ? '+' : '')}${a}.workspace_id = ${r.workspaceId} and (${reach})${scope})`
}

/** SQL condition: page `id` is set "not public" itself, rather than by what is above it. As ownPublic() in shared/model.ts. */
export const closedWhere = (id: SQL) => sql`exists (select 1 from prop_value own where own.page_id = ${id} and
  ((own.property_id = ${SYS.public} and own.value_json = 'false') or (own.property_id = ${LEGACY_VISIBILITY_KEY} and own.value_json <> '"public"')))`

/** SQL condition: a share link reaches the row by where it is. A page closed by its own setting keeps itself and what is below it out. */
export function sharedBelow(s: Pick<Shared, 'by' | 'below' | 'rowsOf'>, alias = 'page', narrowed: boolean | { childrenOf: string } = false): SQL | null {
  const a = sql.raw(`"${alias}"`)
  const open = (from: SQL) => sql`${s.below} in (with recursive up(id) as (select ${from} union select u.parent_id from page u join up on u.id = up.id where u.id <> ${s.below} and u.parent_id is not null and not ${closedWhere(sql`u.id`)}) select id from up)`
  const parent = typeof narrowed === 'object' ? narrowed.childrenOf : null
  const where = parent !== null && s.rowsOf.includes(parent) ? sql`not ${closedWhere(sql`${a}.id`)}`
    : !s.below ? null
    : parent !== null ? sql`not ${closedWhere(sql`${a}.id`)} and ${open(sql`${parent}`)}`
    : open(sql`${a}.id`)
  return where && sql`(${where} and ${accessWhere(s.by, FULL, alias, narrowed)})`
}

/** Which of `ids` the reader has at least `need` on (live pages only). */
export async function permitted(db: DB, r: Reader, ids: string[], need = VIEW): Promise<Set<string>> {
  const out = new Set<string>()
  // The condition binds up to ~6 parameters of its own; keep the id list well under D1's 100.
  for (const c of chunk([...new Set(ids)], 1.2)) {
    const rows = await db.select({ id: t.page.id }).from(t.page)
      .where(and(inArray(t.page.id, c), sql`${t.page.deletedAt} is null`, accessWhere(r, need, 'page', true)))
    for (const row of rows) out.add(row.id)
  }
  return out
}

// ---- personal access (page_access) ----

type Personal = Map<string, { level: number, creator: boolean }>

function applyOwn(inherited: Personal, createdBy: string | null, grants: { userId: string, level: number }[]): Personal {
  const next: Personal = new Map(inherited)
  // A nearer grant replaces an inherited one, but nothing lowers a creator's full access.
  for (const g of grants) if (!next.get(g.userId)?.creator) next.set(g.userId, { level: g.level, creator: false })
  if (createdBy) next.set(createdBy, { level: FULL, creator: true })
  return next
}

async function grantsOf(db: DB, ids: string[]) {
  const out = new Map<string, { userId: string, level: number }[]>()
  for (const c of chunk(ids, 1)) {
    for (const g of await db.select().from(t.pageGrant).where(inArray(t.pageGrant.pageId, c))) {
      out.set(g.pageId, [...(out.get(g.pageId) ?? []), { userId: g.userId, level: g.level }])
    }
  }
  return out
}

/**
 * Recompute page_access for a page and its whole subtree from grants and creators along the ancestor chain.
 * Run after anything that changes those: creating, moving or restoring a page, changing a grant.
 */
export async function rebuildPersonalAccess(db: DB, pageId: string) {
  // The chain above the page, root first.
  const chain: { id: string, createdBy: string | null }[] = []
  const [self] = await db.select({ parentId: t.page.parentId }).from(t.page).where(eq(t.page.id, pageId))
  if (!self) return
  for (let cur = self.parentId, guard = 0; cur && guard < 100; guard++) {
    const [p] = await db.select({ id: t.page.id, parentId: t.page.parentId, createdBy: t.page.createdBy }).from(t.page).where(eq(t.page.id, cur))
    if (!p) break
    chain.unshift(p)
    cur = p.parentId
  }
  const chainGrants = await grantsOf(db, chain.map(c => c.id))
  let inherited: Personal = new Map()
  for (const c of chain) inherited = applyOwn(inherited, c.createdBy, chainGrants.get(c.id) ?? [])

  let frontier: { id: string, inherited: Personal }[] = [{ id: pageId, inherited }]
  while (frontier.length) {
    const ids = frontier.map(f => f.id)
    const rows: { id: string, createdBy: string | null }[] = []
    for (const c of chunk(ids, 1)) rows.push(...await db.select({ id: t.page.id, createdBy: t.page.createdBy }).from(t.page).where(inArray(t.page.id, c)))
    const byId = new Map(rows.map(r => [r.id, r]))
    const grants = await grantsOf(db, ids)
    const put: { pageId: string, userId: string, level: number }[] = []
    const next: typeof frontier = []
    const own = new Map<string, Personal>()
    for (const f of frontier) {
      const mine = applyOwn(f.inherited, byId.get(f.id)?.createdBy ?? null, grants.get(f.id) ?? [])
      own.set(f.id, mine)
      for (const [userId, v] of mine) if (v.level > NONE) put.push({ pageId: f.id, userId, level: v.level })
    }
    for (const c of chunk(ids, 1)) await db.delete(t.pageAccess).where(inArray(t.pageAccess.pageId, c))
    for (const c of chunk(put, 3)) await db.insert(t.pageAccess).values(c)
    for (const c of chunk(ids, 1)) {
      for (const k of await db.select({ id: t.page.id, parentId: t.page.parentId }).from(t.page).where(inArray(t.page.parentId, c))) {
        next.push({ id: k.id, inherited: own.get(k.parentId!)! })
      }
    }
    frontier = next
  }
}
