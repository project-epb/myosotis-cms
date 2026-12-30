import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm'
import { slidesTree, themeOf } from '@/shared/slide-render'
import { parseDeck } from '@/shared/slides'
import { ulid } from 'ulid'
import { chunk, type DB } from '../db'
import { keyBetween } from '@/shared/order'
import { bumpEpoch } from '../cache'
import { notifyChange } from '../live/notify'
import { writeBody } from '../live/rooms'
import type { BodyEdit } from './body'
import type { Row } from '@/shared/view'
import type { SeenBy, TreeNode } from '../live/hub'
import { sortText } from '@/shared/row-order'
import * as t from '../db/schema'
import { canLead, extractRefs, imageCount, imageFiles, parseMd, videoFiles, type Node } from '@/shared/markdown'
import { canvasRefs, parseCanvas } from '@/shared/canvas'
import { blocksText, canvasBlocks, dropMarks, excerptOf, plainBlocks, propertyText, textBlocks } from '@/shared/page-text'
import { fileIdOf, fileIdsIn } from '@/shared/file-ref'
import { mentionedIds } from '@/shared/refs'
import {
  CHILDREN_CAP, COALESCE_MS, SYS, contentModelOf, tsxImports, coverProblem, level, ownAccess, ownPublic, ownStyle, decodeSlot, encodeSlot, iconProblem, slugProblem, slugsOf,
  type CollectionSchema, type Props, type SlotRole, type SlotsPayload, type ViewDef, type Face,
} from '@/shared/model'
import { VIEW, rebuildPersonalAccess } from './access'
import { noteCodeWrite } from './code'
import { logAction, logRevision, type By } from './log'
import { pageImage, withPictures } from './page-text'

export class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly body?: unknown) { super(message) }
}

export async function sha1(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')
}

export type SlotShas = Partial<Record<SlotRole, string>>

export interface LoadedPage {
  page: typeof t.page.$inferSelect
  revId: string | null
  shas: SlotShas
  slots: SlotsPayload
}

export async function getSlotShas(db: DB, revId: string): Promise<SlotShas> {
  const rows = await db.select().from(t.slot).where(eq(t.slot.revId, revId))
  return Object.fromEntries(rows.map(r => [r.role, r.contentSha1]))
}

export async function readSlots(db: DB, shas: SlotShas): Promise<SlotsPayload> {
  const list = Object.values(shas)
  if (!list.length) return {}
  const rows = await db.select().from(t.content).where(inArray(t.content.sha1, list))
  const bySha = new Map(rows.map(r => [r.sha1, r.body]))
  const out: Record<string, unknown> = {}
  for (const [role, sha] of Object.entries(shas)) {
    const body = bySha.get(sha!)
    if (body !== undefined) out[role] = decodeSlot(role as SlotRole, body)
  }
  return out as SlotsPayload
}

/** A page and its current slots, for a batch; assemblePage puts the two answers together. */
export const pageQueries = (db: DB, id: string) => [
  db.select().from(t.page).where(eq(t.page.id, id)),
  db.select({ role: t.slot.role, sha: t.slot.contentSha1, body: t.content.body }).from(t.page)
    .innerJoin(t.slot, eq(t.slot.revId, t.page.latestRevId))
    .leftJoin(t.content, eq(t.content.sha1, t.slot.contentSha1))
    .where(eq(t.page.id, id)),
] as const
export function assemblePage([page]: (typeof t.page.$inferSelect)[], rows: { role: string, sha: string, body: string | null }[]): LoadedPage {
  if (!page) throw new HttpError(404, '页面不存在')
  const slots: Record<string, unknown> = {}
  for (const r of rows) if (r.body !== null) slots[r.role] = decodeSlot(r.role as SlotRole, r.body)
  return { page, revId: page.latestRevId, shas: Object.fromEntries(rows.map(r => [r.role, r.sha])), slots: slots as SlotsPayload }
}
export async function loadPage(db: DB, id: string): Promise<LoadedPage> {
  const [page, slots] = await db.batch(pageQueries(db, id))
  return assemblePage(page, slots)
}

export async function getCollectionSchema(db: DB, collectionId: string): Promise<CollectionSchema | null> {
  const [col] = await db.select({ kind: t.page.kind, rev: t.page.latestRevId, body: t.content.body }).from(t.page)
    .leftJoin(t.slot, and(eq(t.slot.revId, t.page.latestRevId), eq(t.slot.role, 'schema')))
    .leftJoin(t.content, eq(t.content.sha1, t.slot.contentSha1))
    .where(eq(t.page.id, collectionId))
  if (!col || col.kind !== 'collection' || !col.rev) return null
  return col.body === null ? { properties: [] } : decodeSlot('schema', col.body) as CollectionSchema
}

/** The collection a page belongs to: its parent, when the parent is a collection. */
export async function parentCollection(db: DB, page: typeof t.page.$inferSelect) {
  if (!page.parentId) return null
  const [parent] = await db.select().from(t.page).where(eq(t.page.id, page.parentId))
  return parent?.kind === 'collection' ? parent : null
}

// ---- writing ----

async function storeContents(db: DB, slots: SlotsPayload): Promise<SlotShas> {
  const shas: SlotShas = {}
  const now = Date.now()
  for (const [role, value] of Object.entries(slots)) {
    if (value === undefined) continue
    const body = encodeSlot(role as SlotRole, value)
    const sha = await sha1(body)
    shas[role as SlotRole] = sha
    const inserted = await db.insert(t.content).values({ sha1: sha, size: body.length, body, createdAt: now })
      .onConflictDoNothing().returning({ sha1: t.content.sha1 })
    if (inserted.length) await indexFileRefs(db, sha, role as SlotRole, value)
  }
  return shas
}

async function indexFileRefs(db: DB, sha: string, role: SlotRole, value: unknown) {
  let candidates: string[] = []
  // By text alone, whatever the body is: contents are shared by hash and carry no model, and a canvas line that cannot
  // be read must not lose its image to the sweep. Naming a file without showing it only keeps the file. Each content is
  // indexed once, when first stored: a rule that finds more does nothing for those stored before it.
  if (role === 'main') candidates = fileIdsIn(value as string)
  else if (role === 'props') {
    // props carry no type info, so any string that is a known file id counts as a reference.
    for (const v of Object.values(value as Props)) {
      if (Array.isArray(v)) candidates.push(...v.filter(x => typeof x === 'string'))
      // Single-file props such as sys.cover / sys.icon hold `upload:<id>`.
      else if (typeof v === 'string') { const id = fileIdOf(v); if (id) candidates.push(id) }
    }
  }
  if (!candidates.length) return
  const known: { id: string }[] = []
  for (const c of chunk([...new Set(candidates)], 1)) known.push(...await db.select({ id: t.file.id }).from(t.file).where(inArray(t.file.id, c)))
  if (!known.length) return
  for (const c of chunk(known, 2)) {
    await db.insert(t.fileRef).values(c.map(k => ({ contentSha1: sha, fileId: k.id }))).onConflictDoNothing()
    await db.update(t.file).set({ orphanSince: null }).where(inArray(t.file.id, c.map(k => k.id)))
  }
}

export interface SaveInput {
  userId: string
  /** sha1 of each slot the client based its edit on */
  base: SlotShas
  slots: SlotsPayload
  comment?: string
  /** Skip the coalescing window (rollback, explicit milestones). */
  forceNew?: boolean
  /** Defaults to `web`; agent edits never merge into the owner's editor revisions. */
  source?: string
  /** Close the resulting revision: the editor is leaving the page. */
  seal?: boolean
  /**
   * Write `main` straight to D1. Only for the page's room (which owns the body) and for a page being created
   * (no room exists yet). Every other body write is handed to the room.
   */
  direct?: boolean
  /** Find-and-replace on the current body, applied by the room. */
  bodyEdits?: BodyEdit[]
  /** Agent edits: the name shown on its cursor after the change. */
  cursorName?: string
}

export interface SaveResult { revId: string, shas: SlotShas, merged: boolean }

/** Emptied, or cut below half while losing at least 200 characters. Ordinary editing stays well short of it. */
function largeDeletion(before: string, after: string) {
  if (!before.trim()) return false
  if (!after.trim()) return true
  return after.length < before.length / 2 && before.length - after.length >= 200
}

export async function savePage(db: DB, id: string, input: SaveInput): Promise<SaveResult> {
  if (!input.direct && (input.slots.main !== undefined || input.bodyEdits)) {
    const { main, ...slots } = input.slots
    return writeBody(id, {
      userId: input.userId, source: input.source ?? 'web', markdown: main, baseMain: input.base.main, edits: input.bodyEdits,
      slots, base: input.base, forceNew: input.forceNew, comment: input.comment, seal: input.seal, cursorName: input.cursorName,
    })
  }
  const current = await loadPage(db, id)
  if (current.page.deletedAt) throw new HttpError(409, '页面已删除')

  // The room's body is authoritative: it merged every concurrent edit already.
  const conflicts = (Object.keys(input.slots) as SlotRole[])
    .filter(role => !(input.direct && role === 'main') && (input.base[role] ?? null) !== (current.shas[role] ?? null))
  if (conflicts.length) {
    throw new HttpError(409, '页面已被其他地方修改', { conflict: true, roles: conflicts, revId: current.revId, shas: current.shas, slots: current.slots })
  }
  if (input.slots.props) {
    // Dead key from before visibility levels; never written again.
    delete (input.slots.props as Props)['sys.published']
    assertAccessProps(input.slots.props)
    await assertSlugsFree(db, current.page, input.slots.props)
    assertMedia(input.slots.props)
  }
  if (input.slots.schema) validateSchema(input.slots.schema)

  const newShas = await storeContents(db, input.slots)
  const changed = (Object.keys(newShas) as SlotRole[]).filter(role => newShas[role] !== current.shas[role])
  if (!changed.length && current.revId) return { revId: current.revId, shas: current.shas, merged: true }

  const now = Date.now()
  const [latest] = current.revId ? await db.select().from(t.revision).where(eq(t.revision.id, current.revId)) : []
  const source = input.source ?? 'web'
  // A big deletion never merges: merging overwrites the open revision, and whatever was written in it and then
  // deleted (a select-all slip) would be gone from the history. The text before the deletion stays a revision.
  const deletes = changed.includes('main') && largeDeletion(current.slots.main ?? '', input.slots.main ?? '')
  const canMerge = !input.forceNew && !deletes && latest && !latest.sealed && latest.userId === input.userId && latest.source === source && now - latest.updatedAt < COALESCE_MS
  const shas = { ...current.shas, ...newShas }

  const revId = canMerge ? latest.id : ulid()
  const logged = logRevision(db, { revId, page: current.page, first: !current.revId, before: current.slots, after: input.slots, changed, userId: input.userId, source, comment: input.comment ?? '', at: now })
  if (canMerge) {
    await db.batch([
      db.update(t.revision).set({ updatedAt: now, ...(input.comment ? { comment: input.comment } : {}) }).where(eq(t.revision.id, revId)),
      ...changed.map(role => db.insert(t.slot).values({ revId, role, contentSha1: newShas[role]! })
        .onConflictDoUpdate({ target: [t.slot.revId, t.slot.role], set: { contentSha1: newShas[role]! } })),
      ...logged,
    ])
  } else {
    await db.batch([
      db.insert(t.revision).values({ id: revId, pageId: id, parentRevId: current.revId, userId: input.userId, comment: input.comment ?? '', source, createdAt: now, updatedAt: now }),
      db.insert(t.slot).values(Object.entries(shas).map(([role, sha]) => ({ revId, role, contentSha1: sha! }))),
      db.update(t.page).set({ latestRevId: revId }).where(eq(t.page.id, id)),
      ...logged,
    ])
  }
  await db.update(t.page).set({ updatedAt: now }).where(eq(t.page.id, id))
  if (changed.includes('main') && contentModelOf(input.slots.props ?? current.slots.props) === 'tsx') {
    await noteCodeWrite(db, id, { userId: input.userId, source, before: current.shas.main, after: newShas.main! })
  }
  const { node, accessChanged, cascaded, row } = await materialize(db, id)
  if (current.page.kind === 'collection' && changed.includes('schema')) await rematerializeMembers(db, id, changedIds(current.slots.schema, input.slots.schema))
  if (input.seal) await db.update(t.revision).set({ sealed: true }).where(eq(t.revision.id, revId))
  notifyChange({ type: 'page', pageId: id, parentId: current.page.parentId, revId, shas: shas as Record<string, string>, source, userId: input.userId, ...(cascaded ? {} : { node }),
    ...(row ? { row } : {}), ...(row || accessChanged || !current.revId ? { seen: await seenBy(db, node, accessChanged || !current.revId) } : {}), ...(current.revId ? {} : { created: true }) })
  return { revId, shas, merged: !!canMerge }
}

/** Close the page's latest revision so the next edit starts a new one (editor left without pending changes). */
export async function sealLatest(db: DB, pageId: string) {
  const [p] = await db.select({ latestRevId: t.page.latestRevId }).from(t.page).where(eq(t.page.id, pageId))
  if (p?.latestRevId) await db.update(t.revision).set({ sealed: true }).where(eq(t.revision.id, p.latestRevId))
  return { ok: true }
}

/** slug → title of the live page holding it in this workspace, for the given candidates (excluding `self`). */
async function slugHolders(db: DB, workspaceId: string, slugs: string[], self: string) {
  if (!slugs.length) return new Map<string, string>()
  const rows = await db.select({ slug: t.pageSlug.slug, title: t.page.title }).from(t.pageSlug)
    .innerJoin(t.page, eq(t.page.id, t.pageSlug.pageId))
    .where(and(eq(t.pageSlug.workspaceId, workspaceId), inArray(t.pageSlug.slug, slugs), sql`${t.pageSlug.pageId} != ${self}`, isNull(t.page.deletedAt)))
  return new Map(rows.map(r => [r.slug, r.title || '未命名']))
}

async function assertSlugsFree(db: DB, page: typeof t.page.$inferSelect, props: Props) {
  const slugs = slugsOf(props)
  for (const slug of slugs) { const problem = slugProblem(slug); if (problem) throw new HttpError(400, problem) }
  if (new Set(slugs).size !== slugs.length) throw new HttpError(400, 'slug 有重复')
  const taken = await slugHolders(db, page.workspaceId, slugs, page.id)
  if (taken.size) { const [slug, title] = [...taken][0]; throw new HttpError(400, `slug「${slug}」已被页面「${title}」使用`) }
}

/**
 * After a restore or a move into another workspace: drop the page's slugs that are now taken there (with a
 * revision saying so) and re-index the rest. Pages are handled in order, so earlier ones win ties.
 */
export async function reconcileSlugs(db: DB, ids: string[], userId: string, reason: string) {
  // Only pages that own addresses need anything here; most of a moved subtree has none.
  const holders: string[] = []
  for (const c of chunk(ids, 1)) {
    const rows = await db.select({ pageId: t.propValue.pageId }).from(t.propValue).where(and(inArray(t.propValue.pageId, c), eq(t.propValue.propertyId, SYS.slugs)))
    holders.push(...rows.map(r => r.pageId))
  }
  for (const c of chunk(holders, 1)) await db.delete(t.pageSlug).where(inArray(t.pageSlug.pageId, c))
  for (const id of ids.filter(i => holders.includes(i))) {
    const p = await loadPage(db, id)
    const slugs = slugsOf(p.slots.props ?? {})
    const taken = await slugHolders(db, p.page.workspaceId, slugs, id)
    if (taken.size) {
      const props = { ...(p.slots.props ?? {}), [SYS.slugs]: slugs.filter(s => !taken.has(s)) }
      await savePage(db, id, { userId, base: p.shas, slots: { props }, forceNew: true, comment: `${reason}：移除已被占用的 slug ${[...taken.keys()].join('、')}` })
    } else {
      await materialize(db, id)
    }
  }
}

function assertAccessProps(props: Props) {
  const a = props[SYS.access], p = props[SYS.public], c = props[SYS.copyable]
  if (a !== undefined && ownAccess({ [SYS.access]: a }) === undefined) throw new HttpError(400, '成员权限无效')
  if (p !== undefined && typeof p !== 'boolean') throw new HttpError(400, '公开设置无效')
  if (c !== undefined && typeof c !== 'boolean') throw new HttpError(400, '「允许复制」的设置无效')
}

export function assertMedia(props: Props) {
  const icon = props[SYS.icon], cover = props[SYS.cover]
  if (icon !== undefined && icon !== null) {
    const problem = typeof icon === 'string' ? iconProblem(icon) : '图标格式不对'
    if (problem) throw new HttpError(400, problem)
  }
  if (cover !== undefined && cover !== null) {
    const problem = typeof cover === 'string' ? coverProblem(cover) : '封面格式不对'
    if (problem) throw new HttpError(400, problem)
  }
}

/** Names are the keys components, `:prop`, queries and agents read values by: two alike would hide one's values. */
function validateSchema(schema: CollectionSchema) {
  const ids = new Set<string>(), names = new Set<string>()
  for (const p of schema.properties) {
    if (!p.id || p.id.startsWith('sys.')) throw new HttpError(400, '属性 id 无效')
    if (ids.has(p.id)) throw new HttpError(400, '属性 id 重复')
    ids.add(p.id)
    if (names.has(p.name)) throw new HttpError(400, `已有同名属性「${p.name}」`)
    names.add(p.name)
  }
}

export interface CreateInput {
  userId: string
  parentId: string | null
  /** Required for a top-level page; a child page always joins its parent's workspace. */
  workspaceId?: string
  kind: 'page' | 'collection'
  title: string
  main?: string
  props?: Props
  schema?: CollectionSchema
  views?: ViewDef[]
  id?: string
  createdAt?: number
  /** Position among siblings; defaults to the end. */
  sortKey?: string
  source?: string
  comment?: string
}

/** A page's first version, and where the page is. */
export interface CreatedPage { id: string, parentId: string | null, workspaceId: string, revId: string, shas: SlotShas }

export const createPage = async (db: DB, input: CreateInput): Promise<string> => (await makePage(db, input)).id

function firstSlots(input: CreateInput): SlotsPayload {
  const slots: SlotsPayload = {
    main: input.main ?? '',
    props: { ...input.props, [SYS.title]: input.title },
  }
  if (input.kind === 'collection') {
    slots.schema = input.schema ?? { properties: [] }
    slots.views = input.views ?? defaultViews(slots.schema)
  }
  return slots
}

/** A page row without a version may still be written by the request that made it, for this long. */
const MAKING_MS = 60_000

/**
 * The page this same request made before, when its answer was lost (spec: 2026-12-29-write-before-created, 1); null when
 * there is none and it has to be made. Asked before anything else about the request: its parent may be gone since.
 *
 * The hashes are those of what the request asks for, not of the first version: saves within the merge window go into
 * that one, and a client given their hashes would write over them.
 */
export async function madeBefore(db: DB, input: CreateInput & { id: string }): Promise<CreatedPage | null> {
  const [page] = await db.select().from(t.page).where(eq(t.page.id, input.id))
  if (!page) return null
  if (page.createdBy !== input.userId) throw new HttpError(409, '页面 id 已存在', { code: 'id_taken' })
  if (!page.latestRevId) {
    if (Date.now() - page.createdAt < MAKING_MS) throw new HttpError(503, '页面正在创建，请稍后再试')
    await db.delete(t.page).where(and(eq(t.page.id, page.id), isNull(t.page.latestRevId)))
    return null
  }
  // It may have been cut off after the version was stored.
  if (!page.deletedAt) await materialize(db, page.id)
  const [first] = await db.select({ id: t.revision.id }).from(t.revision).where(eq(t.revision.pageId, page.id)).orderBy(t.revision.createdAt).limit(1)
  const shas: SlotShas = {}
  for (const [role, value] of Object.entries(firstSlots(input))) shas[role as SlotRole] = await sha1(encodeSlot(role as SlotRole, value))
  return { id: page.id, parentId: page.parentId, workspaceId: page.workspaceId, revId: first.id, shas }
}

export async function makePage(db: DB, input: CreateInput): Promise<CreatedPage> {
  const id = input.id ?? ulid()
  const now = input.createdAt ?? Date.now()
  let workspaceId = input.workspaceId
  if (input.parentId) {
    const [parent] = await db.select().from(t.page).where(eq(t.page.id, input.parentId))
    if (!parent || parent.deletedAt) throw new HttpError(400, '父页面不存在')
    workspaceId = parent.workspaceId
  }
  if (!workspaceId) throw new HttpError(400, '顶层页面需要指定工作区')
  await db.insert(t.page).values({ id, parentId: input.parentId, workspaceId, createdBy: input.userId, kind: input.kind, title: input.title, sortKey: input.sortKey ?? ulid(now), createdAt: now, updatedAt: now })
  await rebuildPersonalAccess(db, id)
  const { revId, shas } = await savePage(db, id, { userId: input.userId, base: {}, slots: firstSlots(input), forceNew: true, comment: input.comment ?? '创建页面', source: input.source, direct: true })
  return { id, parentId: input.parentId, workspaceId, revId, shas }
}

const defaultViews = (schema: CollectionSchema): ViewDef[] =>
  [{ id: ulid(), name: '表格', type: 'table', filters: [], sorts: [], columns: schema.properties.map(p => p.id) }]

/**
 * Why a page cannot become a collection, or null when it can. Only a page that never had a body qualifies (one
 * whose body was written and cleared still has that writing in its history), with no children (they would turn
 * into members) and not itself a collection's member (collections do not nest).
 */
export async function blockedFromCollection(db: DB, page: typeof t.page.$inferSelect): Promise<string | null> {
  if (page.kind !== 'page') return '已经是集合了'
  if (page.contentModel === 'canvas') return '白板不能转换为集合'
  if (page.contentModel === 'slides') return '幻灯片不能转换为集合'
  if (await parentCollection(db, page)) return '集合的成员不能转换为集合'
  const [child] = await db.select({ id: t.page.id }).from(t.page).where(and(eq(t.page.parentId, page.id), isNull(t.page.deletedAt))).limit(1)
  if (child) return '有子页面的页面不能转换为集合'
  const [written] = await db.select({ rev: t.slot.revId }).from(t.slot)
    .innerJoin(t.revision, eq(t.revision.id, t.slot.revId))
    .where(and(eq(t.revision.pageId, page.id), eq(t.slot.role, 'main'), sql`${t.slot.contentSha1} != ${await sha1('')}`)).limit(1)
  if (written) return '写过正文的页面不能转换为集合'
  return null
}

/** Turn an untouched page into an empty collection, as if it had been created as one. */
export async function convertToCollection(db: DB, id: string, userId: string) {
  const [page] = await db.select().from(t.page).where(eq(t.page.id, id))
  if (!page || page.deletedAt) throw new HttpError(404, '页面不存在')
  const blocked = await blockedFromCollection(db, page)
  if (blocked) throw new HttpError(409, blocked)
  // The kind goes first: the save below announces the page, and its tree entry must already say collection.
  await db.update(t.page).set({ kind: 'collection' }).where(eq(t.page.id, id))
  const schema: CollectionSchema = { properties: [] }
  return savePage(db, id, { userId, base: {}, slots: { schema, views: defaultViews(schema) }, forceNew: true, comment: '转换为集合', direct: true })
}

// ---- derived tables ----

/** Pictures, and then videos, looked at from the top of a body before the page goes without one. */
const LEAD_CANDIDATES = 50
/** What of a body can stand for the page: its first picture that can, else its first video whose cover can. By file id. */
async function leadImage(db: DB, tree: Node): Promise<string | null> {
  const pictures = imageFiles(tree).slice(0, LEAD_CANDIDATES), videos = videoFiles(tree).slice(0, LEAD_CANDIDATES)
  const read = async (ids: string[]) => new Map(!ids.length ? [] :
    (await db.select({ id: t.file.id, width: t.file.width, height: t.file.height, face: t.file.face, poster: t.file.poster }).from(t.file).where(inArray(t.file.id, ids))).map(f => [f.id, f]))
  const seen = await read(pictures), picture = pictures.find(id => { const f = seen.get(id); return canLead(f?.width, f?.height, f?.face) })
  if (picture) return picture
  const covers = await read(videos)
  return videos.find(id => { const f = covers.get(id); return !!f?.poster && canLead(f.width, f.height) }) ?? null
}

/**
 * What to select from for the live pages (`p`) whose current revision references a file (`r.file_id`), and in which slot
 * (`s`). `cross join` keeps SQLite to this order, and `revision` leads to the page by its id: no index has `latest_rev_id`,
 * and joined by that alone SQLite reads every page of the workspace for every file.
 */
export const CURRENT_USE = sql`file_ref r
  cross join slot s on s.content_sha1 = r.content_sha1
  cross join revision v on v.id = s.rev_id
  cross join page p on p.id = v.page_id and p.latest_rev_id = s.rev_id and p.deleted_at is null`

/** Pages whose current revision uses a file in one of these slots. */
const pagesUsing = (db: DB, fileId: string, roles: SlotRole[]) =>
  db.all<{ id: string }>(sql`select distinct p.id as id from ${CURRENT_USE} where r.file_id = ${fileId} and s.role in ${roles}`)

/** Once a face is noted in a picture that could not stand for a page without one, look again at the pages it is on. */
export async function reconsiderLead(db: DB, file: { id: string, width: number | null, height: number | null, face: Face | null }) {
  if (canLead(file.width, file.height) || !canLead(file.width, file.height, file.face)) return
  for (const { id } of await pagesUsing(db, file.id, ['main'])) await materialize(db, id)
}

/** Once a video has its cover, or a person set the face in a picture, look again at the pages it is on, and have those on screen show it. */
export async function pictureChanged(db: DB, fileId: string) {
  for (const { id } of await pagesUsing(db, fileId, ['main', 'props'])) {
    const { page, revId, shas } = await loadPage(db, id), { node, row } = await materialize(db, id)
    // With the hashes it already had: an open editor then knows that nothing it holds changed.
    notifyChange({ type: 'page', pageId: id, parentId: page.parentId, revId, shas: shas as Record<string, string>, node, ...(row ? { row, seen: await seenBy(db, node, false) } : {}) })
  }
}

/**
 * Rebuild everything derived from the page's latest slots. Returns its tree entry, whether its effective access
 * settings changed, and whether there are pages below that may inherit them (`cascaded`).
 */
export async function materialize(db: DB, pageId: string): Promise<{ node: TreeNode, accessChanged: boolean, cascaded: boolean, row?: Row }> {
  const { page, slots } = await loadPage(db, pageId)
  const props = slots.props ?? {}
  const col = await parentCollection(db, page)
  const schema = col ? await getCollectionSchema(db, col.id) : null
  const defs = new Map(schema?.properties.map(p => [p.id, p]) ?? [])

  const slugs = slugsOf(props)
  const slug = slugs[0] ?? null
  const [parentRow] = page.parentId ? await db.select({ memberAccess: t.page.memberAccess, isPublic: t.page.isPublic }).from(t.page).where(eq(t.page.id, page.parentId)) : []
  const own = ownAccess(props)
  const memberAccess = own !== undefined ? level(own) : parentRow?.memberAccess ?? 0
  const isPublic = ownPublic(props) ?? parentRow?.isPublic ?? false
  const values = Object.entries(props).filter(([k]) => k.startsWith('sys.') || defs.has(k)).map(([k, v]) => {
    const st = sortText(v, defs.get(k))
    return { pageId, propertyId: k, valueJson: JSON.stringify(v), valueText: st.text, valueNum: st.num }
  })
  const relations = [...defs.values()].filter(d => d.type === 'relation').flatMap(d => {
    const v = props[d.id]
    return Array.isArray(v) ? [...new Set(v)].map((to, i) => ({ fromPage: pageId, propertyId: d.id, toPage: to, position: i })) : []
  })
  // Mentions, includes and TSX imports all count as links: a template lists the pages that use it.
  const body = slots.main ?? ''
  const model = contentModelOf(slots.props)
  const canvas = model === 'canvas' ? parseCanvas(body) : null
  const deck = model === 'slides' ? parseDeck(body) : null
  const tree = model === 'markdown' ? parseMd(body) : deck && slidesTree(deck)
  const refs = canvas ? { pages: canvasRefs(canvas).pages, includes: [] } : model === 'tsx' ? { pages: tsxImports(body), includes: [] }
    : deck ? extractRefs(slidesTree(deck, true)) : tree ? extractRefs(tree) : { pages: [], includes: [] }
  // A member's text properties are written like prose (「哥哥：:page{#…}」), so pages named there are links too.
  const inProps = (internal: boolean) => [...defs.values()].flatMap(d => d.type === 'text' && !!d.internal === internal && typeof props[d.id] === 'string' ? mentionedIds(props[d.id] as string) : [])
  const style = ownStyle(props)?.id, theme = deck && themeOf(deck)
  const open = new Set([...refs.pages, ...refs.includes, ...inProps(false), ...(style ? [style] : []), ...(theme ? [theme] : [])])
  const links = [...new Set([...open, ...inProps(true)])].map(to => ({ fromPage: pageId, toPage: to, internal: !open.has(to) }))
  // The page's words: the body and text-like property values. A React component or style page's body is source code: it
  // stays out, and its description stands in, so searches find the page by what it is, never by matching its code.
  // The index has no trace of a page that is only named by its id: whoever may read this page would find it by a title
  // they may not see, or by a piece of the id. search() finds such pages through page_link.
  const textValues = values.filter(v => !v.propertyId.startsWith('sys.') && v.valueText).map(v => propertyText(v.valueText as string))
  const blocks = canvas ? canvasBlocks(canvas) : tree ? textBlocks(tree) : plainBlocks(String(props[SYS.description] ?? ''))
  const words = { pageId, text: [blocksText(blocks), ...textValues].filter(Boolean).join('\n'), excerpt: excerptOf(blocks) }
  const searchBody = dropMarks(words.text)

  const ftsRowid = page.ftsRowid ?? await claimFtsRowid(db, pageId)
  const title = String(props[SYS.title] ?? '')
  const icon = typeof props[SYS.icon] === 'string' && props[SYS.icon] ? props[SYS.icon] as string : null
  const bodyLen = new TextEncoder().encode((slots.main ?? '').trim()).length
  const contentModel = model
  const coverFile = tree && await leadImage(db, tree)
  const images = tree ? imageCount(tree) : 0
  const slugRows = slugs.map((s, i) => ({ workspaceId: page.workspaceId, slug: s, pageId, position: i }))
  const viewRows = page.kind === 'collection' ? (slots.views ?? []).map(v => ({ viewId: v.id, collectionId: pageId })) : []

  // D1 bills a written row (index entries included) far above a read one, and most saves change only a few
  // derived rows (a body edit changes no property values at all). So read what is stored, all by indexed
  // page keys, and write only the difference. The writes still go in one batch, the only atomic unit D1 has.
  const [curValues, curRelations, curLinks, curSlugs, curViews, [curWords]] = await db.batch([
    db.select({ pageId: t.propValue.pageId, propertyId: t.propValue.propertyId, valueJson: t.propValue.valueJson, valueText: t.propValue.valueText, valueNum: t.propValue.valueNum }).from(t.propValue).where(eq(t.propValue.pageId, pageId)),
    db.select({ fromPage: t.relation.fromPage, propertyId: t.relation.propertyId, toPage: t.relation.toPage, position: t.relation.position }).from(t.relation).where(eq(t.relation.fromPage, pageId)),
    db.select({ fromPage: t.pageLink.fromPage, toPage: t.pageLink.toPage, internal: t.pageLink.internal }).from(t.pageLink).where(eq(t.pageLink.fromPage, pageId)),
    db.select({ workspaceId: t.pageSlug.workspaceId, slug: t.pageSlug.slug, pageId: t.pageSlug.pageId, position: t.pageSlug.position }).from(t.pageSlug).where(eq(t.pageSlug.pageId, pageId)),
    db.select({ viewId: t.viewOwner.viewId, collectionId: t.viewOwner.collectionId }).from(t.viewOwner).where(eq(t.viewOwner.collectionId, pageId)),
    db.select().from(t.pageText).where(eq(t.pageText.pageId, pageId)),
  ])
  const dValues = diffRows(curValues, values, r => r.propertyId)
  const dRelations = diffRows(curRelations, relations, r => `${r.propertyId}\n${r.toPage}`)
  const dLinks = diffRows(curLinks, links, r => r.toPage)
  const dSlugs = diffRows(curSlugs, slugRows, r => `${r.workspaceId}\n${r.slug}`)
  const dViews = diffRows(curViews, viewRows, r => r.viewId)
  const accessChanged = memberAccess !== page.memberAccess || isPublic !== page.isPublic
  const pageChanged = title !== page.title || slug !== page.slug || accessChanged || coverFile !== page.coverFile || bodyLen !== page.bodyLen || images !== page.imageCount || icon !== page.icon || contentModel !== page.contentModel

  const writes = [
    ...(pageChanged ? [db.update(t.page).set({ title, slug, memberAccess, isPublic, coverFile, bodyLen, imageCount: images, icon, contentModel }).where(eq(t.page.id, pageId))] : []),
    ...chunk(dValues.gone, 1).map(c => db.delete(t.propValue).where(and(eq(t.propValue.pageId, pageId), inArray(t.propValue.propertyId, c.map(r => r.propertyId))))),
    ...chunk(dValues.put, 5).map(c => db.insert(t.propValue).values(c).onConflictDoUpdate({
      target: [t.propValue.pageId, t.propValue.propertyId],
      set: { valueJson: sql`excluded.value_json`, valueText: sql`excluded.value_text`, valueNum: sql`excluded.value_num` },
    })),
    ...dRelations.gone.map(r => db.delete(t.relation).where(and(eq(t.relation.fromPage, pageId), eq(t.relation.propertyId, r.propertyId), eq(t.relation.toPage, r.toPage)))),
    ...chunk(dRelations.put, 4).map(c => db.insert(t.relation).values(c).onConflictDoUpdate({
      target: [t.relation.fromPage, t.relation.propertyId, t.relation.toPage], set: { position: sql`excluded.position` },
    })),
    ...chunk(dLinks.gone, 1).map(c => db.delete(t.pageLink).where(and(eq(t.pageLink.fromPage, pageId), inArray(t.pageLink.toPage, c.map(r => r.toPage))))),
    ...chunk(dLinks.put, 3).map(c => db.insert(t.pageLink).values(c).onConflictDoUpdate({ target: [t.pageLink.fromPage, t.pageLink.toPage], set: { internal: sql`excluded.internal` } })),
    ...dSlugs.gone.map(r => db.delete(t.pageSlug).where(and(eq(t.pageSlug.workspaceId, r.workspaceId), eq(t.pageSlug.slug, r.slug), eq(t.pageSlug.pageId, pageId)))),
    // A slug taken by another page keeps its owner (assertSlugsFree rejects that on save); only ours move.
    ...chunk(dSlugs.put, 4).map(c => db.insert(t.pageSlug).values(c).onConflictDoUpdate({
      target: [t.pageSlug.workspaceId, t.pageSlug.slug], set: { position: sql`excluded.position` }, setWhere: sql`${t.pageSlug.pageId} = excluded.page_id`,
    })),
    ...chunk(dViews.gone, 1).map(c => db.delete(t.viewOwner).where(and(eq(t.viewOwner.collectionId, pageId), inArray(t.viewOwner.viewId, c.map(r => r.viewId))))),
    ...chunk(dViews.put, 2).map(c => db.insert(t.viewOwner).values(c).onConflictDoUpdate({ target: t.viewOwner.viewId, set: { collectionId: pageId } })),
    ...(curWords?.text !== words.text || curWords.excerpt !== words.excerpt ? [db.insert(t.pageText).values(words).onConflictDoUpdate({ target: t.pageText.pageId, set: { text: words.text, excerpt: words.excerpt } })] : []),
  ]
  if (writes.length) await db.batch(writes as [typeof writes[number], ...typeof writes])
  const cascaded = accessChanged && await propagateAccess(db, pageId, { memberAccess, isPublic })
  await bumpEpoch(db, page.workspaceId)
  // page_fts is a virtual table outside the drizzle schema; raw statements cannot join db.batch.
  // By rowid only: `where page_id = ?` scans every row of the index (see page.ftsRowid). An FTS5 write
  // rewrites the document's trigram postings, so an unchanged document is left alone.
  const stored = await db.get<{ title: string, body: string }>(sql`select title, body from page_fts where rowid = ${ftsRowid}`)
  if (!stored || stored.title !== title || stored.body !== searchBody) {
    await db.run(sql`delete from page_fts where rowid = ${ftsRowid}`)
    await db.run(sql`insert into page_fts (rowid, page_id, title, body) values (${ftsRowid}, ${pageId}, ${title}, ${searchBody})`)
  }
  return {
    node: { id: pageId, parentId: page.parentId, workspaceId: page.workspaceId, kind: page.kind, title, sortKey: page.sortKey, memberAccess, isPublic, icon, bodyLen, contentModel, updatedAt: page.updatedAt },
    accessChanged, cascaded,
    // A collection member as queryRows lists it, so viewers patch the row instead of rereading the table.
    row: schema ? (await withPictures(db, [{
      id: pageId, title, slug, isPublic, createdAt: page.createdAt, updatedAt: page.updatedAt, images, coverFile, sortKey: page.sortKey, ...pageImage(props, coverFile),
      props: Object.fromEntries(values.map(v => [v.propertyId, JSON.parse(v.valueJson)])),
    }], schema))[0] : undefined,
  }
}

/** Who may see a page, for a live message. `personal` costs a query: for pages that come or go, or whose access changed. */
export async function seenBy(db: DB, page: Pick<TreeNode, 'id' | 'memberAccess' | 'isPublic'>, personal: boolean): Promise<SeenBy> {
  const seen = { memberAccess: page.memberAccess, isPublic: page.isPublic }
  if (!personal) return seen
  const own = await db.select({ userId: t.pageAccess.userId, level: t.pageAccess.level }).from(t.pageAccess)
    .where(and(eq(t.pageAccess.pageId, page.id), gte(t.pageAccess.level, VIEW))).orderBy(t.pageAccess.userId)
  return { ...seen, users: own.map(a => a.userId), levels: own.map(a => a.level) }
}

/**
 * What to write to turn `current` into `next`: rows whose key is gone, and rows that are new or differ (by
 * their JSON; both sides list the same fields in the same order). Keys are the table's primary key columns
 * besides the page's own id.
 */
function diffRows<T>(current: T[], next: T[], key: (r: T) => string): { gone: T[], put: T[] } {
  const cur = new Map(current.map(r => [key(r), JSON.stringify(r)]))
  const nextKeys = new Set(next.map(key))
  return {
    gone: current.filter(r => !nextKeys.has(key(r))),
    put: next.filter(r => cur.get(key(r)) !== JSON.stringify(r)),
  }
}

/**
 * Give a page its page_fts rowid, once. D1 has no multi-statement transactions, so this is two statements
 * that are each atomic: take a unique number, then set it only if no concurrent save set one first; the loser
 * adopts the winner's. A wasted number is harmless; two rowids for one page would leave an orphan index row.
 */
async function claimFtsRowid(db: DB, pageId: string): Promise<number> {
  const [seq] = await db.all<{ value: number }>(sql`insert into meta (key, value) values ('fts_seq', 1) on conflict(key) do update set value = value + 1 returning value`)
  const [won] = await db.all<{ fts_rowid: number }>(sql`update page set fts_rowid = ${seq.value} where id = ${pageId} and fts_rowid is null returning fts_rowid`)
  if (won) return won.fts_rowid
  const [row] = await db.select({ ftsRowid: t.page.ftsRowid }).from(t.page).where(eq(t.page.id, pageId))
  return row.ftsRowid!
}

type Inherited = { memberAccess: number, isPublic: boolean }

/** Push effective access settings down to descendants that inherit them (those without their own setting). False when the page has none. */
async function propagateAccess(db: DB, pageId: string, value: Inherited): Promise<boolean> {
  let below = false
  let frontier: { id: string, value: Inherited }[] = [{ id: pageId, value }]
  while (frontier.length) {
    const next: typeof frontier = []
    for (const parent of frontier) {
      const kids = await db.select({ id: t.page.id, memberAccess: t.page.memberAccess, isPublic: t.page.isPublic }).from(t.page).where(and(eq(t.page.parentId, parent.id), isNull(t.page.deletedAt)))
      if (!kids.length) continue
      below = true
      const own = new Map<string, Props>()
      for (const c of chunk(kids.map(k => k.id), 1)) {
        const rows = await db.select({ pageId: t.propValue.pageId, propertyId: t.propValue.propertyId, valueJson: t.propValue.valueJson }).from(t.propValue)
          .where(and(inArray(t.propValue.pageId, c), inArray(t.propValue.propertyId, [SYS.access, SYS.public, 'sys.visibility'])))
        for (const r of rows) own.set(r.pageId, { ...own.get(r.pageId), [r.propertyId]: JSON.parse(r.valueJson) })
      }
      for (const k of kids) {
        const props = own.get(k.id) ?? {}
        const oa = ownAccess(props), op = ownPublic(props)
        const v = { memberAccess: oa !== undefined ? level(oa) : parent.value.memberAccess, isPublic: op ?? parent.value.isPublic }
        // Already equal means its subtree is consistent too; stop there.
        if (v.memberAccess === k.memberAccess && v.isPublic === k.isPublic) continue
        await db.update(t.page).set(v).where(eq(t.page.id, k.id))
        next.push({ id: k.id, value: v })
      }
    }
    frontier = next
  }
  return below
}

/**
 * Ids of the properties and options whose change shows in what materialize stores for a member holding a value of
 * them. A new property counts: its values may be there already, when an older version of the collection is restored.
 */
export function changedIds(before?: CollectionSchema, after?: CollectionSchema): string[] {
  const ids: string[] = []
  const differ = <T extends { id: string }>(a: T[] = [], b: T[] = [], key: (x: T) => string) => {
    const was = new Map(a.map(x => [x.id, key(x)])), is = new Map(b.map(x => [x.id, key(x)]))
    for (const id of new Set([...was.keys(), ...is.keys()])) if (was.get(id) !== is.get(id)) ids.push(id)
  }
  differ(before?.properties, after?.properties, p => `${p.type} ${!!p.internal}`)
  differ(before?.properties.flatMap(p => p.options ?? []), after?.properties.flatMap(p => p.options ?? []), o => o.name)
  return ids
}

/** Only the members with a value of one of `ids`: a collection may have hundreds, and each costs several round trips. */
async function rematerializeMembers(db: DB, collectionId: string, ids: string[]) {
  if (!ids.length) return
  const members = await db.select({ id: t.page.id }).from(t.page)
    .innerJoin(t.slot, and(eq(t.slot.revId, t.page.latestRevId), eq(t.slot.role, 'props')))
    .innerJoin(t.content, eq(t.content.sha1, t.slot.contentSha1))
    .where(and(eq(t.page.parentId, collectionId), isNull(t.page.deletedAt),
      sql`exists (select 1 from json_each(${JSON.stringify(ids)}) i where instr(${t.content.body}, '"' || i.value || '"'))`))
  for (const m of members) await materialize(db, m.id)
}

// ---- history ----

export async function listRevisions(db: DB, pageId: string) {
  return db.select().from(t.revision).where(eq(t.revision.pageId, pageId)).orderBy(desc(t.revision.createdAt))
}

/**
 * A body that never made it into the page, kept as a revision just before the latest one: there to read, compare and
 * roll back to, while the page stays as it is.
 */
export async function keepAside(db: DB, pageId: string, r: { userId: string, source: string, main: string, comment: string }) {
  const { revId, shas } = await loadPage(db, pageId)
  const [latest] = revId ? await db.select().from(t.revision).where(eq(t.revision.id, revId)) : []
  const { main } = await storeContents(db, { main: r.main })
  const id = ulid(), at = (latest?.createdAt ?? Date.now()) - 1
  await db.batch([
    db.insert(t.revision).values({ id, pageId, parentRevId: latest?.parentRevId ?? null, userId: r.userId, comment: r.comment, source: r.source, sealed: true, createdAt: at, updatedAt: at }),
    db.insert(t.slot).values(Object.entries({ ...shas, main }).map(([role, sha]) => ({ revId: id, role, contentSha1: sha! }))),
  ])
}

export async function loadRevision(db: DB, revId: string) {
  const [rev] = await db.select().from(t.revision).where(eq(t.revision.id, revId))
  if (!rev) throw new HttpError(404, '版本不存在')
  const shas = await getSlotShas(db, revId)
  return { rev, shas, slots: await readSlots(db, shas) }
}

export async function rollback(db: DB, pageId: string, revId: string, userId: string) {
  const target = await loadRevision(db, revId)
  if (target.rev.pageId !== pageId) throw new HttpError(400, '版本不属于这个页面')
  const current = await loadPage(db, pageId)
  // Not `web`: an older body coming back is not the owner's own edit, so TSX review does not pass it (core/code.ts).
  return savePage(db, pageId, { userId, base: current.shas, slots: target.slots, forceNew: true, comment: `回滚到 ${revId}`, source: 'rollback' })
}

// ---- tree & lifecycle ----

/** Live ids of `id` and everything below it, and how many children it has, up to CHILDREN_CAP. */
async function subtreeIds(db: DB, id: string, workspaceId: string): Promise<{ ids: string[], children: number }> {
  const all = await db.select({ id: t.page.id, parentId: t.page.parentId }).from(t.page).where(and(eq(t.page.workspaceId, workspaceId), isNull(t.page.deletedAt)))
  const ids = [id]
  for (let i = 0; i < ids.length; i++) for (const p of all) if (p.parentId === ids[i]) ids.push(p.id)
  return { ids, children: Math.min(CHILDREN_CAP, all.filter(p => p.parentId === id).length) }
}

export async function deletePage(db: DB, id: string, by: By) {
  const [self] = await db.select({ id: t.page.id, parentId: t.page.parentId, workspaceId: t.page.workspaceId, title: t.page.title, memberAccess: t.page.memberAccess, isPublic: t.page.isPublic }).from(t.page).where(eq(t.page.id, id))
  if (!self) throw new HttpError(404, '页面不存在')
  const { ids: doomed } = await subtreeIds(db, id, self.workspaceId)
  const at = Date.now()
  for (const c of chunk(doomed, 1)) await db.update(t.page).set({ deletedAt: at }).where(inArray(t.page.id, c))
  // Trashed pages give their addresses back; restoring re-claims whichever are still free.
  for (const c of chunk(doomed, 1)) await db.delete(t.pageSlug).where(inArray(t.pageSlug.pageId, c))
  await logAction(db, 'delete', self, by, { pages: doomed.length })
  await bumpEpoch(db, self.workspaceId)
  notifyChange({ type: 'tree', pageId: id, move: { from: self.parentId }, below: doomed.length - 1, seen: await seenBy(db, self, true) })
  return doomed
}

/** Files the current revisions of `ids` reference. */
export async function filesOf(db: DB, ids: string[]): Promise<string[]> {
  const files = new Set<string>()
  for (const c of chunk(ids, 1)) {
    const rows = await db.selectDistinct({ fileId: t.fileRef.fileId }).from(t.fileRef)
      .innerJoin(t.slot, eq(t.slot.contentSha1, t.fileRef.contentSha1))
      .innerJoin(t.page, eq(t.page.latestRevId, t.slot.revId))
      .where(inArray(t.page.id, c))
    for (const r of rows) files.add(r.fileId)
  }
  return [...files]
}

/** Let `workspaceId` use those files (after a move or copy between workspaces). */
export async function shareFiles(db: DB, ids: string[], workspaceId: string) {
  for (const c of chunk((await filesOf(db, ids)).map(fileId => ({ fileId, workspaceId })), 2)) await db.insert(t.fileWorkspace).values(c).onConflictDoNothing()
}

export interface MoveTo {
  parentId: string | null
  /** Target workspace of a top-level move; ignored under a parent. Defaults to the page's own. */
  workspaceId?: string
  prevId?: string | null
  nextId?: string | null
}

/**
 * Re-parent and/or reorder, possibly into another workspace. prevId/nextId are the visible neighbours at the
 * drop position (either may be absent); the new key is placed strictly between their keys, so only this row
 * is written.
 */
export async function movePage(db: DB, id: string, to: MoveTo, by: By) {
  const [self] = await db.select().from(t.page).where(eq(t.page.id, id))
  if (!self || self.deletedAt) throw new HttpError(404, '页面不存在')
  let workspaceId = to.workspaceId ?? self.workspaceId
  if (to.parentId) {
    const [parent] = await db.select({ workspaceId: t.page.workspaceId, deletedAt: t.page.deletedAt }).from(t.page).where(eq(t.page.id, to.parentId))
    if (!parent || parent.deletedAt) throw new HttpError(400, '目标页面不存在')
    workspaceId = parent.workspaceId
  } else {
    const [ws] = await db.select({ id: t.workspace.id }).from(t.workspace).where(eq(t.workspace.id, workspaceId))
    if (!ws) throw new HttpError(400, '工作区不存在')
  }
  const siblingsWhere = and(to.parentId ? eq(t.page.parentId, to.parentId) : and(isNull(t.page.parentId), eq(t.page.workspaceId, workspaceId)), isNull(t.page.deletedAt))
  const siblings = await db.select({ id: t.page.id, sortKey: t.page.sortKey }).from(t.page).where(siblingsWhere)
  const { ids: subtree, children } = await subtreeIds(db, id, self.workspaceId)
  if (to.parentId && subtree.includes(to.parentId)) throw new HttpError(400, '不能把页面移动到它自己的子页面下')
  const neighbour = (nid: string | null | undefined) => {
    if (!nid) return null
    const n = siblings.find(x => x.id === nid)
    if (!n || nid === id) throw new HttpError(400, '相邻页面不在目标位置')
    return n.sortKey
  }
  let prev = neighbour(to.prevId)
  const next = neighbour(to.nextId)
  // No neighbours given: append after the last sibling.
  if (!to.prevId && !to.nextId) prev = siblings.filter(p => p.id !== id).map(p => p.sortKey).sort().at(-1) ?? null
  if (prev !== null && next !== null && prev >= next) throw new HttpError(400, '相邻页面顺序不对')
  const set = { parentId: to.parentId, sortKey: keyBetween(prev, next, ulid()) }
  await db.update(t.page).set(set).where(eq(t.page.id, id))
  // Sibling order shows on the public site, so even a pure reorder is a content change. After the write: an answer
  // built in between would be kept, old order and all, under the new epoch.
  await bumpEpoch(db, self.workspaceId)
  const move = { from: self.parentId, to: to.parentId }
  if (self.parentId === to.parentId && workspaceId === self.workspaceId) notifyChange({ type: 'tree', pageId: id, parentId: to.parentId, move, sortKey: set.sortKey })
  if (workspaceId !== self.workspaceId) {
    // New workspace: the subtree moves along, re-claims its slugs there (losing any that are taken) and
    // brings its files.
    for (const c of chunk(subtree, 1)) await db.update(t.page).set({ workspaceId }).where(inArray(t.page.id, c))
    await shareFiles(db, subtree, workspaceId)
    // The one it left shows it no more; materialize below sees to the one it came to.
    await bumpEpoch(db, self.workspaceId)
    await reconcileSlugs(db, subtree, by.userId, '移到其他工作区')
    await logAction(db, 'move', self, by, { workspace: 'out' })
    await logAction(db, 'move', { ...self, workspaceId }, by, { workspace: 'in' })
  } else if (self.parentId !== to.parentId) {
    await logAction(db, 'move', self, by, { from: self.parentId, to: to.parentId })
  }
  if (self.parentId !== to.parentId || workspaceId !== self.workspaceId) {
    const below = subtree.length - 1, before = below ? await seenBy(db, self, true) : null
    await rebuildPersonalAccess(db, id)
    // Inherited access and collection membership follow the new parent; descendants inherit via propagation.
    const { node, cascaded, row } = await materialize(db, id)
    const seen = await seenBy(db, node, true)
    const inherited = cascaded || (!!before && JSON.stringify([before.users, before.levels]) !== JSON.stringify([seen.users, seen.levels]))
    // Only now: its values, and who may see it, are those it has in the new place.
    notifyChange({ type: 'tree', pageId: id, parentId: to.parentId, move, sortKey: set.sortKey, node: { ...node, children }, below, ...(inherited ? { cascaded: true } : {}), seen, ...(row ? { row } : {}) })
  }
  return { ...set, workspaceId }
}

// ---- references ----

/** `internal` ones come from internal properties: for people who work here, never for websites. */
export async function backlinks(db: DB, pageId: string) {
  const links = await db.select({ id: t.page.id, title: t.page.title, kind: t.page.kind, internal: t.pageLink.internal })
    .from(t.pageLink).innerJoin(t.page, eq(t.page.id, t.pageLink.fromPage))
    .where(and(eq(t.pageLink.toPage, pageId), isNull(t.page.deletedAt)))
  const rels = await db.select({ id: t.page.id, title: t.page.title, parentId: t.page.parentId, propertyId: t.relation.propertyId })
    .from(t.relation).innerJoin(t.page, eq(t.page.id, t.relation.fromPage))
    .where(and(eq(t.relation.toPage, pageId), isNull(t.page.deletedAt)))
  // Group inbound relations by (source collection, property) so the UI can label them.
  const groups = new Map<string, { collectionId: string, collectionTitle: string, propertyId: string, propertyName: string, internal: boolean, pages: { id: string, title: string }[] }>()
  const schemaCache = new Map<string, CollectionSchema | null>()
  for (const r of rels) {
    const colId = r.parentId!
    if (!schemaCache.has(colId)) schemaCache.set(colId, await getCollectionSchema(db, colId))
    const key = `${colId}/${r.propertyId}`
    if (!groups.has(key)) {
      const [col] = await db.select({ title: t.page.title }).from(t.page).where(eq(t.page.id, colId))
      const def = schemaCache.get(colId)?.properties.find(p => p.id === r.propertyId)
      groups.set(key, { collectionId: colId, collectionTitle: col?.title ?? '', propertyId: r.propertyId, propertyName: def?.name ?? '已删除属性', internal: !!def?.internal, pages: [] })
    }
    groups.get(key)!.pages.push({ id: r.id, title: r.title })
  }
  return { links, relations: [...groups.values()] }
}

/** Titles for mention rendering and relation chips. Deleted pages come back as missing. */
export async function pageTitles(db: DB, ids: string[]) {
  if (!ids.length) return {}
  const rows = []
  for (const c of chunk([...new Set(ids)], 1)) {
    rows.push(...await db.select({ id: t.page.id, title: t.page.title, slug: t.page.slug, kind: t.page.kind, workspaceId: t.page.workspaceId, parentId: t.page.parentId, icon: t.page.icon, bodyLen: t.page.bodyLen, contentModel: t.page.contentModel })
      .from(t.page).where(and(inArray(t.page.id, c), isNull(t.page.deletedAt))))
  }
  return Object.fromEntries(rows.map(r => [r.id, r]))
}
