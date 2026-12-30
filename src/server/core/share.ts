import { and, desc, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import { canvasRefs, canvasTarget, parseCanvas } from '@/shared/canvas'
import { INCLUDE_HEAD_RE } from '@/shared/include'
import { extractRefs } from '@/shared/markdown'
import { slidesTree } from '@/shared/slide-render'
import { isHidden, parseDeck } from '@/shared/slides'
import { chunk, type DB } from '../db'
import * as t from '../db/schema'
import { FULL, accessWhere, closedWhere, memberRole, permitted, personReader, readerFor, sharedBelow, type Reader } from './access'
import { findViewCollection } from './collections'
import { partsOf, type Part } from './preview'

// What a share link reaches (spec: 2026-12-30-share-scope). The holder reads as an anonymous visitor who may also read:
// the shared page; with `contents`, what the page being looked at shows; with `subpages`, the pages below the shared one.

const ID_RE = /(?<![0-9A-Za-z])[0-9A-HJKMNP-TV-Z]{26}(?![0-9A-Za-z])/g
const idsIn = (text: string) => text.match(ID_RE) ?? []

/** Views embedded in a part, page cards on it, and ids its components may query: their source names them, or they are handed them. */
function named(p: Part, isRoot: boolean): { views: string[], cards: string[], ids: string[] } {
  if (p.model === 'tsx') return { views: [], cards: [], ids: idsIn(p.body) }
  if (p.model === 'css') return { views: [], cards: [], ids: [] }
  const handed = [...p.body.matchAll(INCLUDE_HEAD_RE)].flatMap(m => idsIn(m[0]))
  // Canvases and slides embedded in another page show a warning only.
  if (p.model === 'canvas') {
    if (!isRoot) return { views: [], cards: [], ids: [] }
    const canvas = parseCanvas(p.body)
    return {
      views: [...canvasRefs(canvas).views, ...canvas.nodes.flatMap(n => n.type === 'text' ? extractRefs(n.text).views : [])],
      cards: canvas.nodes.flatMap(n => { const to = n.type === 'file' ? canvasTarget(n.file) : null; return to?.kind === 'page' ? [to.id] : [] }),
      ids: handed,
    }
  }
  if (p.model === 'slides') {
    if (!isRoot) return { views: [], cards: [], ids: [] }
    const deck = parseDeck(p.body)
    return { views: extractRefs(slidesTree(deck)).views, cards: [], ids: [...handed, ...deck.slides.filter(s => !isHidden(s)).flatMap(s => idsIn(JSON.stringify(s.data)))] }
  }
  return { views: extractRefs(p.body).views, cards: [], ids: handed }
}

interface Shown {
  /** Included pages, components and what they import, a deck's theme; the page itself too. */
  parts: string[]
  /** Pages shown as cards on a canvas. */
  cards: string[]
  /** Collections whose rows are shown. */
  rowsOf: string[]
  /** Of those, the ones components may query, which reaches every row. */
  queried: string[]
}

/** What page `at` shows, of what `by` may share: public pages and those they have full access to. */
async function shownOn(db: DB, by: Reader, at: string): Promise<Shown> {
  const anon = await readerFor(db, { kind: 'anon' }, by.workspaceId)
  const may = async (ids: string[]) => new Set([...await permitted(db, by, ids, FULL), ...await permitted(db, anon, ids)])
  const parts = await partsOf(db, by, at, async ids => (await may(ids)).add(at))
  const all = parts.map(p => named(p, p.id === at))
  const viewed = (await Promise.all([...new Set(all.flatMap(n => n.views))].map(id => findViewCollection(db, id)))).filter(id => id !== null)
  const candidates = [...new Set([at, ...viewed, ...all.flatMap(n => n.ids)])], collections = new Set<string>()
  for (const c of chunk(candidates, 1)) {
    for (const p of await db.select({ id: t.page.id }).from(t.page).where(and(inArray(t.page.id, c), eq(t.page.kind, 'collection'), isNull(t.page.deletedAt)))) collections.add(p.id)
  }
  const cards = [...new Set(all.flatMap(n => n.cards))]
  const ok = (await may([...collections, ...cards])).add(at)
  const readable = (ids: string[]) => [...new Set(ids)].filter(id => collections.has(id) && ok.has(id))
  return { parts: parts.map(p => p.id), cards: cards.filter(id => ok.has(id)), rowsOf: readable([at, ...viewed, ...all.flatMap(n => n.ids)]), queried: readable(all.flatMap(n => n.ids)) }
}

const personIn = async (db: DB, workspaceId: string, userId: string) => personReader(workspaceId, userId, await memberRole(db, workspaceId, userId))

/** Links that have not expired. */
export const liveShare = () => or(isNull(t.shareLink.expiresAt), gt(t.shareLink.expiresAt, Date.now()))
/** Expired links work no more already; this lets go of them. */
export const sweepShares = (db: DB) => db.delete(t.shareLink).where(lte(t.shareLink.expiresAt, Date.now()))

/** A share link as opened at one page. */
export interface OpenShare {
  reader: Reader
  /** The page the link was made for. */
  root: string
  subpages: boolean
  /** Which of `ids` it opens as pages of their own. */
  opens: (ids: string[]) => Promise<Set<string>>
  /** Whether the component runtime may ask for page `id`: its body or properties (`code`), or a collection's members (`query`). */
  covers: (id: string, what: 'code' | 'query') => Promise<boolean>
}

/**
 * The link `token`, its holder looking at page `at` (default: the shared one). Null for a link that is not there,
 * has expired or whose page is gone; when it does not open `at`, that page shows nothing of its own.
 */
export async function openShare(db: DB, token: string, at?: string): Promise<OpenShare | null> {
  const [link] = await db.select({ root: t.shareLink.pageId, contents: t.shareLink.contents, subpages: t.shareLink.subpages, grantedBy: t.shareLink.grantedBy, workspaceId: t.page.workspaceId })
    .from(t.shareLink).innerJoin(t.page, eq(t.page.id, t.shareLink.pageId)).where(and(eq(t.shareLink.token, token), liveShare(), isNull(t.page.deletedAt)))
  if (!link) return null
  const { root, workspaceId } = link
  const by = link.grantedBy ? await personIn(db, workspaceId, link.grantedBy) : null
  const below = by && link.subpages ? sharedBelow({ by, below: root, rowsOf: [] }, 'page', true) : null
  const opens = async (ids: string[]) => {
    const out = new Set(ids.filter(id => id === root))
    if (below) for (const c of chunk([...new Set(ids)], 1.5)) for (const p of await db.select({ id: t.page.id }).from(t.page).where(and(inArray(t.page.id, c), isNull(t.page.deletedAt), below))) out.add(p.id)
    return out
  }
  const viewing = at && at !== root && (await opens([at])).has(at) ? at : root
  // Read again for every request a component makes, a few rows for each part: nothing is stored.
  const shown = by && link.contents ? await shownOn(db, by, viewing) : null
  const reader = await readerFor(db, { kind: 'anon' }, workspaceId)
  if (by) reader.shared = { by, ids: [...new Set([root, ...shown?.parts ?? [], ...shown?.cards ?? [], ...shown?.rowsOf ?? []])], below: link.subpages ? root : null, rowsOf: shown?.rowsOf ?? [] }
  // A link older than its switches stands for nobody and reaches its page alone.
  else reader.shared = { by: reader, ids: [root], below: null, rowsOf: [] }
  return {
    reader, root, subpages: link.subpages, opens,
    covers: async (id, what) => (what === 'code' ? shown?.parts : shown?.queried)?.includes(id) || (await opens([id])).has(id),
  }
}

/** Links one page of the list shows. */
const LISTED = 50
const linkColumns = { token: t.shareLink.token, createdAt: t.shareLink.createdAt, contents: t.shareLink.contents, subpages: t.shareLink.subpages, expiresAt: t.shareLink.expiresAt, grantedBy: t.user.name }

/** The links to page `id`, newest first. */
export const sharesOf = (db: DB, id: string) => db.select(linkColumns).from(t.shareLink).leftJoin(t.user, eq(t.user.id, t.shareLink.grantedBy))
  .where(and(eq(t.shareLink.pageId, id), liveShare())).orderBy(desc(t.shareLink.createdAt))

/** The links of a workspace to pages the reader could share themselves, newest first, a slice at a time. */
export async function listShares(db: DB, r: Reader, offset: number) {
  const rows = await db.select({ ...linkColumns, page: { id: t.page.id, title: t.page.title, kind: t.page.kind } })
    .from(t.shareLink).innerJoin(t.page, eq(t.page.id, t.shareLink.pageId)).leftJoin(t.user, eq(t.user.id, t.shareLink.grantedBy))
    .where(and(liveShare(), isNull(t.page.deletedAt), accessWhere(r, FULL, 'page', true)))
    .orderBy(desc(t.shareLink.createdAt), t.shareLink.token).limit(LISTED + 1).offset(offset)
  return { links: rows.slice(0, LISTED), more: rows.length > LISTED }
}

export interface ShareScope {
  /** Pages that are not public and would be shown along; `rows`: a collection, by the rows its view shows; `all`: one whose every row can be read. */
  contents: { id: string, title: string, as: 'page' | 'card' | 'rows' | 'all' }[]
  /** Pages below, and how many were left out with everything under them for being set "not public". */
  subpages: number
  closed: number
}

/** What a link to page `id` made or changed by this person would reach, for the dialog. */
export async function shareScope(db: DB, by: Reader, id: string): Promise<ShareScope> {
  const shown = await shownOn(db, by, id)
  const as = new Map<string, ShareScope['contents'][number]['as']>([
    ...shown.cards.map(x => [x, 'card'] as const), ...shown.parts.map(x => [x, 'page'] as const),
    ...shown.rowsOf.map(x => [x, 'rows'] as const), ...shown.queried.map(x => [x, 'all'] as const),
  ])
  as.delete(id)
  const contents: ShareScope['contents'] = []
  for (const c of chunk([...as.keys()], 1)) {
    for (const p of await db.select({ id: t.page.id, title: t.page.title }).from(t.page).where(and(inArray(t.page.id, c), eq(t.page.isPublic, false)))) contents.push({ ...p, as: as.get(p.id)! })
  }
  const [n] = await db.all<{ open: number | null, closed: number | null }>(sql`
    with recursive sub(id, closed) as (
      select c.id, ${closedWhere(sql`c.id`)} from page c where c.parent_id = ${id} and c.deleted_at is null
      union all select c.id, ${closedWhere(sql`c.id`)} from sub cross join page c on c.parent_id = sub.id where sub.closed = 0 and c.deleted_at is null)
    select sum(sub.closed = 0 and ${accessWhere(by, FULL, 'p', true)}) as open, sum(sub.closed) as closed from sub cross join page p on p.id = sub.id`)
  return { contents, subpages: n?.open ?? 0, closed: n?.closed ?? 0 }
}
