import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import type { DB } from '../db'
import * as t from '../db/schema'
import { COPY_BATCH, rewriteIds, viewIdsIn, type CopyPlan, type GroupPage } from '@/shared/copy'
import { SYS, contentModelOf, type CollectionSchema, type Props, type ViewDef } from '@/shared/model'
import { readersSource } from '@/shared/slides'
import { EDIT, VIEW, accessWhere, memberRole, pageReader, permitted, readerFor, type Reader } from './access'
import { approve } from './code'
import { fileRows } from './cms'
import type { By } from './log'
import { HttpError, createPage, deletePage, filesOf, loadPage, pageTitles, sha1, shareFiles } from './pages'
import { signTicket, verifyTicket } from './ticket'
import { purgePage } from './trash'

// Copying a page with everything below it, and reading it for an export (spec: 2026-12-28-copy-pages). People of the
// page's workspace get what they can see, whole. Anyone else gets pages that are public and may be copied, as visitors
// see them.

const MAX_PAGES = 2000

/** A list as one bound parameter. */
const among = (ids: string[]) => sql`(select value from json_each(${JSON.stringify(ids)}))`

/** Whether people of other workspaces may copy the page: its own setting, else the nearest one above. The page must be public as well. */
export async function isCopyable(db: DB, pageId: string | null): Promise<boolean> {
  if (!pageId) return false
  const [row] = await db.all<{ v: string }>(sql`
    with recursive up(id, depth) as (select ${pageId}, 0 union all select p.parent_id, up.depth + 1 from up cross join page p on p.id = up.id where p.parent_id is not null and up.depth < 100)
    select v.value_json as v from up cross join prop_value v on v.page_id = up.id and v.property_id = ${SYS.copyable} order by up.depth limit 1`)
  return row?.v === 'true'
}

/** Whether `userId` may copy the page, and what of it: `own` is all of it. */
async function source(db: DB, userId: string, id: string): Promise<{ own: boolean, reader: Reader }> {
  const found = await pageReader(db, userId, id)
  const [page] = await db.select({ deletedAt: t.page.deletedAt }).from(t.page).where(eq(t.page.id, id))
  if (!found || found.level < VIEW || page?.deletedAt) throw new HttpError(404, '页面不存在')
  if (found.reader.role) return { own: true, reader: found.reader }
  if (!await isCopyable(db, id)) throw new HttpError(403, '作者没有允许复制这个页面')
  return { own: false, reader: await readerFor(db, { kind: 'anon' }, found.reader.workspaceId) }
}

interface Group extends CopyPlan { views: string[], reader: Reader }

async function gather(db: DB, userId: string, id: string): Promise<Group> {
  const { own, reader } = await source(db, userId, id)
  const row = {
    id: t.page.id, kind: t.page.kind, title: t.page.title, parentId: t.page.parentId, workspaceId: t.page.workspaceId, model: t.page.contentModel, isPublic: t.page.isPublic,
    seen: sql<number>`${accessWhere(reader, VIEW, 'page', true)}`,
    copyable: sql<string | null>`(select v.value_json from prop_value v where v.page_id = "page"."id" and v.property_id = ${SYS.copyable})`,
  }
  const [root] = await db.select(row).from(t.page).where(eq(t.page.id, id))
  const all = [root], allowed = new Map([[id, true]])
  let skipped = 0
  // A level at a time: parents come before their children.
  for (let level = [id]; level.length;) {
    const kids = await db.select(row).from(t.page).where(and(sql`${t.page.parentId} in ${among(level)}`, isNull(t.page.deletedAt))).orderBy(asc(t.page.sortKey))
    level = []
    for (const k of kids) {
      const may = own || (k.copyable === null ? allowed.get(k.parentId!)! : k.copyable === 'true')
      if (k.seen && may) { all.push(k); allowed.set(k.id, may); level.push(k.id) }
      // To others, a page that is not public is not mentioned.
      else if (own || k.isPublic) skipped++
    }
    if (all.length > MAX_PAGES) throw new HttpError(400, `一次最多复制或导出 ${MAX_PAGES} 个页面，请分成几部分`)
  }
  const pages = all.map(p => p.id)
  const views: string[] = []
  const pointed = new Set((await db.all<{ id: string }>(sql`
    select l.to_page as id from page_link l where l.from_page in ${among(pages)} ${own ? sql`` : sql`and l.internal = 0`}
    union select r.to_page from relation r where r.from_page in ${among(pages)}`)).map(r => r.id))
  const slots = await db.select({ role: t.slot.role, body: t.content.body }).from(t.page)
    .innerJoin(t.slot, eq(t.slot.revId, t.page.latestRevId)).innerJoin(t.content, eq(t.content.sha1, t.slot.contentSha1))
    .where(and(sql`${t.page.id} in ${among(pages)}`, sql`(${t.slot.role} in ('views', 'schema') or (${t.slot.role} = 'main' and instr(${t.content.body}, 'view') > 0))`))
  const embedded = new Set<string>()
  for (const s of slots) {
    if (s.role === 'views') views.push(...(JSON.parse(s.body) as ViewDef[]).map(v => v.id))
    else if (s.role === 'schema') { for (const p of (JSON.parse(s.body) as CollectionSchema).properties) if (p.target && (own || !p.internal)) pointed.add(p.target) }
    else for (const v of viewIdsIn(s.body)) embedded.add(v)
  }
  const elsewhere = [...embedded].filter(v => !views.includes(v))
  if (elsewhere.length) for (const o of await db.select({ id: t.viewOwner.collectionId }).from(t.viewOwner).where(sql`${t.viewOwner.viewId} in ${among(elsewhere)}`)) pointed.add(o.id)
  const inside = new Set(pages), titles = await pageTitles(db, [...pointed].filter(p => !inside.has(p)))
  const visible = await permitted(db, reader, Object.keys(titles))
  return {
    root: { id, title: root.title, kind: root.kind, workspaceId: root.workspaceId, parentId: own ? root.parentId : null },
    own, reader, pages, views, skipped,
    outside: Object.values(titles).filter(p => p.workspaceId === root.workspaceId && (own || visible.has(p.id))).map(p => ({ id: p.id, title: visible.has(p.id) ? p.title : null })),
    components: all.filter(p => p.model === 'tsx').length,
  }
}

export async function planCopy(db: DB, userId: string, id: string): Promise<CopyPlan> {
  const { views: _v, reader: _r, ...plan } = await gather(db, userId, id)
  return plan
}

/** Page settings a copy keeps. Its addresses and who may see it are not among them. */
const KEPT: string[] = [SYS.icon, SYS.cover, SYS.coverPosition, SYS.description, SYS.contentModel, SYS.style, SYS.styleScope, SYS.canvas]

function visitorsViews(views: ViewDef[], schema: CollectionSchema): ViewDef[] {
  const hidden = new Set(schema.properties.filter(p => p.internal).map(p => p.id))
  return views.map(v => {
    const { cover, group, ...rest } = v
    return {
      ...rest, filters: v.filters.filter(f => !hidden.has(f.property)), sorts: v.sorts.filter(s => !hidden.has(s.property)), columns: v.columns.filter(c => !hidden.has(c)),
      ...(cover && !hidden.has(cover) ? { cover } : {}), ...(group && !hidden.has(group) ? { group } : {}),
    }
  })
}

interface Read { page: GroupPage, revId: string | null, mainSha: string | undefined, foreign: boolean }

/** The pages `ids` as this reader takes them, in that order. `keepValues`: the root keeps its values in the collection it is in. */
async function readGroup(db: DB, g: { own: boolean, reader: Reader, root: string }, ids: string[], keepValues: boolean): Promise<Read[]> {
  const ok = await permitted(db, g.reader, ids)
  if (ids.some(id => !ok.has(id))) throw new HttpError(409, '页面在途中被删除或改了权限，请重新开始')
  const schemas = new Map<string, CollectionSchema | null>()
  const out: Read[] = []
  for (const id of ids) {
    const p = await loadPage(db, id), props = p.slots.props ?? {}, parentId = p.page.parentId
    if (parentId && !schemas.has(parentId)) {
      const parent = await loadPage(db, parentId)
      schemas.set(parentId, parent.page.kind === 'collection' ? parent.slots.schema ?? { properties: [] } : null)
    }
    // Values mean something only with the collection that defines them.
    const defs = parentId && (id !== g.root || keepValues) ? schemas.get(parentId)?.properties ?? [] : []
    const keys = [...KEPT, ...defs.filter(d => g.own || !d.internal).map(d => d.id)]
    const kept: Props = Object.fromEntries(keys.filter(k => props[k] !== undefined).map(k => [k, props[k]]))
    const main = p.slots.main ?? '', schema = p.slots.schema ?? { properties: [] }
    out.push({
      revId: p.revId, mainSha: p.shas.main, foreign: props[SYS.foreign] === true,
      page: {
        id, parentId: id === g.root ? null : parentId, kind: p.page.kind, title: p.page.title, sortKey: p.page.sortKey,
        main: !g.own && contentModelOf(props) === 'slides' ? readersSource(main) : main, props: kept,
        ...(p.page.kind === 'collection' ? {
          schema: g.own ? schema : { properties: schema.properties.filter(d => !d.internal) },
          views: g.own ? p.slots.views ?? [] : visitorsViews(p.slots.views ?? [], schema),
        } : {}),
      },
    })
  }
  return out
}

// ---- copying ----

const PURPOSE = 'myo-copy', TICKET_MS = 60 * 60_000

export interface CopyTo { parentId: string | null, /** Of a top-level copy; under a parent it is the parent's. */ workspaceId?: string }
interface Ticket {
  userId: string, root: string, own: boolean, from: string
  parentId: string | null, workspaceId: string
  /** The copy lands next to the original. */
  beside: boolean
  /** Hash of the list of pages and views: the browser holds the list and sends it with every batch. */
  list: string
  nonce: string, at: number
}

async function targetOf(db: DB, userId: string, to: CopyTo): Promise<{ workspaceId: string, kind: 'page' | 'collection' | null }> {
  if (to.parentId) {
    const found = await pageReader(db, userId, to.parentId)
    const [parent] = await db.select({ kind: t.page.kind, deletedAt: t.page.deletedAt }).from(t.page).where(eq(t.page.id, to.parentId))
    if (!found || found.level < VIEW || !parent || parent.deletedAt) throw new HttpError(404, '目标页面不存在')
    if (!found.reader.role || found.level < EDIT) throw new HttpError(403, '没有目标页面的编辑权限')
    return { workspaceId: found.reader.workspaceId, kind: parent.kind }
  }
  if (!to.workspaceId || !['owner', 'member'].includes(await memberRole(db, to.workspaceId, userId) ?? '')) throw new HttpError(403, '只有工作区成员可以复制到顶层')
  return { workspaceId: to.workspaceId, kind: null }
}

const listHash = (l: { pages: string[], views: string[] }) => sha1(JSON.stringify([l.pages, l.views]))

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
/** The id of the copy of `old`: a ULID of the ticket's time whose random part is made from the ticket and the old id, so a batch sent twice means the same pages. */
export async function copyId(ticket: { nonce: string, at: number }, old: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${ticket.nonce}:${old}`)))
  let time = ''
  for (let n = ticket.at, i = 0; i < 10; i++, n = Math.floor(n / 32)) time = B32[n % 32] + time
  return time + [...hash.slice(0, 16)].map(b => B32[b % 32]).join('')
}

/** Fixes what is copied and where to. The browser then asks for it batch by batch (copyBatch). */
export async function startCopy(db: DB, secret: string, userId: string, id: string, to: CopyTo) {
  const g = await gather(db, userId, id)
  const target = await targetOf(db, userId, to)
  if (g.root.kind === 'collection' && target.kind === 'collection') throw new HttpError(400, '集合不能放在另一个集合里')
  const list = { pages: g.pages, views: g.views }
  const [{ parentId }] = await db.select({ parentId: t.page.parentId }).from(t.page).where(eq(t.page.id, id))
  const ticket: Ticket = {
    userId, root: id, own: g.own, from: g.root.workspaceId, parentId: to.parentId, workspaceId: target.workspaceId,
    beside: target.workspaceId === g.root.workspaceId && to.parentId === parentId, list: await listHash(list), nonce: crypto.randomUUID(), at: Date.now(),
  }
  return { ticket: await signTicket(secret, PURPOSE, ticket), root: await copyId(ticket, id), ...list }
}

async function openTicket(secret: string, userId: string, raw: string): Promise<Ticket> {
  const ticket = await verifyTicket<Ticket>(secret, PURPOSE, raw)
  if (!ticket || ticket.userId !== userId || Date.now() - ticket.at > TICKET_MS) throw new HttpError(400, '这次复制已经过期，请重新开始')
  return ticket
}

/** Copies COPY_BATCH pages of the list, from `at` on. Pages already copied are left as they are. */
export async function copyBatch(db: DB, secret: string, userId: string, body: { ticket: string, pages: string[], views: string[], at: number }) {
  const ticket = await openTicket(secret, userId, body.ticket)
  if (await listHash(body) !== ticket.list) throw new HttpError(400, '页面名单和开始时不一致')
  await targetOf(db, userId, ticket)
  const reader = await readerOf(db, ticket)
  const ids = new Map<string, string>()
  for (const id of [...body.pages, ...body.views]) ids.set(id, await copyId(ticket, id))
  const batch = body.pages.slice(body.at, body.at + COPY_BATCH)
  const there = new Set((await db.select({ id: t.page.id, rev: t.page.latestRevId }).from(t.page).where(sql`${t.page.id} in ${among(batch.map(id => ids.get(id)!))}`)).filter(p => p.rev).map(p => p.id))
  const made: string[] = []
  for (const { page, revId, mainSha, foreign } of await readGroup(db, { own: ticket.own, reader, root: ticket.root }, batch.filter(id => !there.has(ids.get(id)!)), ticket.beside)) {
    const next = rewriteIds(page, ids), isRoot = page.id === ticket.root
    const tsx = contentModelOf(page.props) === 'tsx'
    await createPage(db, {
      id: next.id, userId, kind: page.kind, workspaceId: ticket.workspaceId, parentId: isRoot ? ticket.parentId : next.parentId,
      title: isRoot && ticket.beside ? `${page.title || '未命名'} 副本` : page.title, main: next.main, schema: next.schema, views: next.views,
      props: { ...next.props, [SYS.copiedFrom]: [page.id, ...(revId ? [revId] : [])], ...(tsx && (foreign || !ticket.own) ? { [SYS.foreign]: true } : {}) },
      sortKey: isRoot ? undefined : page.sortKey, source: 'copy', comment: '复制页面',
    })
    if (tsx && ticket.own && mainSha) {
      const [ok] = await db.select().from(t.codeApproval).where(and(eq(t.codeApproval.pageId, page.id), eq(t.codeApproval.contentSha1, mainSha)))
      // Only ids differ from what was approved, and they lead to copies made in the same go.
      if (ok) await approve(db, next.id, await sha1(next.main), ok.approvedBy)
    }
    made.push(next.id)
  }
  if (ticket.workspaceId !== ticket.from) await shareFiles(db, made, ticket.workspaceId)
  return { done: Math.min(body.pages.length, body.at + COPY_BATCH) }
}

/** The reader the ticket was made for, with the access they have now. */
async function readerOf(db: DB, ticket: Ticket): Promise<Reader> {
  if (!ticket.own) return readerFor(db, { kind: 'anon' }, ticket.from)
  return readerFor(db, { kind: 'user', userId: ticket.userId }, ticket.from)
}

/** Removes what a failed copy has made, for good. */
export async function undoCopy(db: DB, secret: string, by: By, raw: string) {
  const ticket = await openTicket(secret, by.userId, raw)
  const root = await copyId(ticket, ticket.root)
  const [page] = await db.select({ deletedAt: t.page.deletedAt }).from(t.page).where(eq(t.page.id, root))
  if (!page) return { removed: 0 }
  if (!page.deletedAt) await deletePage(db, root, by)
  return { removed: (await purgePage(db, root, by)).purged.length }
}

// ---- exporting ----

/** Pages of a group for its zip, with the files they use. Only for people of the workspace: this is the content as it is stored. */
export async function exportPages(db: DB, userId: string, rootId: string, ids: string[]) {
  if (ids.length > COPY_BATCH) throw new HttpError(400, `每批最多 ${COPY_BATCH} 个页面`)
  const { own, reader } = await source(db, userId, rootId)
  if (!own) throw new HttpError(403, '只有工作区里的人可以导出')
  const pages = (await readGroup(db, { own, reader, root: rootId }, ids, false)).map(r => r.page)
  const files = await fileRows(db, await filesOf(db, ids))
  return { pages, files: [...files.values()].map(f => ({ id: f.id, name: f.name, mime: f.mime, size: f.size })) }
}
