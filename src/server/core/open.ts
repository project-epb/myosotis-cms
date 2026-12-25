import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { SYS, contentModelOf, isPageId, type CollectionSchema, type Props } from '@/shared/model'
import { MAX_EXPANSIONS, includedIds, type IncludeTarget } from '@/shared/include'
import { canvasRefs, parseCanvas } from '@/shared/canvas'
import { imageIds, mentionedIds } from '@/shared/refs'
import { chunk, type DB } from '../db'
import * as t from '../db/schema'
import { NONE, VIEW, accessWhere, pageReaderQuery, personReader, resolvePageReader, type Reader } from './access'
import { codePolicyFrom, instanceOwnerQuery, stylesOn, type CodeEnv } from './code'
import { queryViews } from './collections'
import { filesInfo } from './files'
import { DEFAULT_NAME } from './instance'
import { HttpError, assemblePage, pageQueries, type LoadedPage } from './pages'
import { DEFAULT_PREFS, prefsKey, type Prefs } from './prefs'
import { pageStylesQuery, type PageStyle } from './styles'
import { chainAbove, entryFor, isAncestorOf, treeEntries, treeList, withAccess, type TreeEntry, type TreeList } from './tree'
import { listWorkspaces, workspaceCss } from './workspaces'

// What the admin reads to start and to show a page, gathered so neither waits on a chain of requests
// (spec: 2026-12-24-page-load).

/** Children per list in the sidebar; collections list fewer members. Same numbers as the client's store. */
const CHILD_PAGE = 100, MEMBER_PAGE = 50
/** Entries brought along for one page; the client asks for the rest itself. */
const MAX_NODES = 300
/** Views brought along for a canvas, and rows of each; the client asks for the rest itself. Rows as in its viewCache.ts. */
const MAX_VIEWS = 10, VIEW_ROWS = 50

export async function boot(db: DB, env: CodeEnv, userId: string, at: { ws?: string, page?: string }, github: boolean) {
  const keys = { name: 'name', icon: 'icon', tsx: 'tsxMode', prefs: prefsKey(userId) }
  const [settings, [user], [first], pages] = await db.batch([
    db.select().from(t.setting).where(inArray(t.setting.key, Object.values(keys))),
    db.select({ id: t.user.id, name: t.user.name, email: t.user.email }).from(t.user).where(eq(t.user.id, userId)),
    instanceOwnerQuery(db),
    db.select({ workspaceId: t.page.workspaceId }).from(t.page).where(eq(t.page.id, at.page ?? '')),
  ])
  const setting = <T>(key: string) => { const row = settings.find(s => s.key === key); return row ? JSON.parse(row.value) as T : undefined }
  const workspaces = await listWorkspaces(db, userId)
  const ws = workspaces.find(w => w.id === pages[0]?.workspaceId) ?? workspaces.find(w => w.id === at.ws) ?? workspaces[0]
  const reader = personReader(ws.id, userId, ws.role)
  const css = stylesOn(env)
  const [tree, globalCss, nodes] = await Promise.all([
    treeList(db, reader, { parent: null, limit: CHILD_PAGE }),
    css ? workspaceCss(db, ws) : null,
    ws.cssPageId ? treeEntries(db, reader, [ws.cssPageId]) : [],
  ])
  return {
    // Signed in, so an account exists and registration is closed (see canRegister).
    instance: { name: setting<string>(keys.name) || DEFAULT_NAME, icon: setting<string>(keys.icon) ?? null, canRegister: false, github, code: codePolicyFrom(setting<string>(keys.tsx), env), css },
    me: { ...user, instanceOwner: first?.id === userId },
    prefs: { ...DEFAULT_PREFS, ...setting<Partial<Prefs>>(keys.prefs) },
    workspaces, current: ws.id, tree, nodes, css: globalCss,
  }
}

/** A page with the reader's level on it, its ancestors and the collection it belongs to, in one round trip. */
export async function openPage(db: DB, userId: string, id: string) {
  const [who, page, slots, above, parents, styles] = await db.batch([
    pageReaderQuery(db, userId, id),
    ...pageQueries(db, id),
    db.select(entryFor({ userId, personal: true })).from(t.page).where(and(isAncestorOf([id]), isNull(t.page.deletedAt))),
    db.select({ id: t.page.id, title: t.page.title, rev: t.page.latestRevId, schema: t.content.body }).from(t.page)
      .leftJoin(t.slot, and(eq(t.slot.revId, t.page.latestRevId), eq(t.slot.role, 'schema')))
      .leftJoin(t.content, eq(t.content.sha1, t.slot.contentSha1))
      .where(and(sql`"page"."id" = (select c.parent_id from page c where c.id = ${id})`, eq(t.page.kind, 'collection'))),
    pageStylesQuery(db, id),
  ])
  const { reader, level } = who[0] ? resolvePageReader(userId, who[0]) : { reader: null, level: NONE }
  if (!reader || level < VIEW) throw new HttpError(404, '页面不存在')
  const loaded = assemblePage(page, slots)
  const ancestors = chainAbove(loaded.page.parentId, new Map(withAccess(reader, above).map(e => [e.id, e])))
  const col = parents[0]
  const schema: CollectionSchema | null = !col?.rev ? null : col.schema === null ? { properties: [] } : JSON.parse(col.schema)
  return { reader, level, loaded, ancestors, collection: col ? { id: col.id, title: col.title, schema } : null, styles }
}

export interface PageExtra {
  /** Children lists for the sidebar and the page itself. */
  lists: TreeList[]
  nodes: TreeEntry[]
  /** Ids looked up for `nodes` but gone or not visible. */
  missing: string[]
  /** Pages the body includes, directly or through another include. */
  includes: Record<string, IncludeTarget>
  /** Size and type of the images in the body or on the canvas. */
  files: Awaited<ReturnType<typeof filesInfo>>
  /** Canvas pages: what a page's card shows besides its tree entry, for the visible ones that have any. */
  cards: Record<string, { cover?: string, description?: string }>
  /** Canvas pages: first rows of the views on it. */
  views: Awaited<ReturnType<typeof queryViews>>
}

/** What showing an opened page needs besides the page: only its content says which, so the client would have to wait to ask. */
export async function pageExtra(db: DB, r: Reader, p: LoadedPage & { ancestors: TreeEntry[], styles: PageStyle[] }, want: { kids: boolean, chain: boolean }): Promise<PageExtra> {
  const model = contentModelOf(p.slots.props), main = p.slots.main ?? ''
  const canvas = model === 'canvas' ? parseCanvas(main) : null
  const onCanvas = canvas ? canvasRefs(canvas) : { pages: [], views: [], files: [] }
  // A canvas's notes are written like bodies, so what they name is found the same way.
  const body = canvas ? canvas.nodes.flatMap(n => n.type === 'text' ? [n.text] : []).join('\n\n') : model === 'markdown' ? main : ''
  const parents = new Map<string, number>()
  const limitOf = (kind: string) => kind === 'collection' ? MEMBER_PAGE : CHILD_PAGE
  if (want.chain) for (const a of p.ancestors) parents.set(a.id, limitOf(a.kind))
  // A collection's page shows its rows, not its children; the sidebar unfolds it only at the top level.
  if (want.kids && (p.page.kind === 'page' || !p.ancestors.length)) parents.set(p.page.id, limitOf(p.page.kind))
  const [lists, files, includes, views] = await Promise.all([
    Promise.all([...parents].map(([parent, limit]) => treeList(db, r, { parent, limit }))),
    filesInfo(db, p.page.workspaceId, [...new Set([...onCanvas.files, ...imageIds(body)])]),
    loadIncludes(db, r, body),
    onCanvas.views.length && r.userId ? queryViews(db, r.userId, onCanvas.views.slice(0, MAX_VIEWS).map(id => ({ id, limit: VIEW_ROWS }))) : [],
  ])
  const have = new Set([...p.ancestors, ...lists.flatMap(l => l.nodes)].map(n => n.id))
  const bodies = [body, ...Object.values(includes).flatMap(i => 'body' in i && i.model === 'markdown' ? [i.body] : [])]
  const ids = [...new Set([p.page.id, ...Object.keys(includes), ...relatedIds(p.slots.props), ...p.styles.map(s => s.id), ...onCanvas.pages, ...bodies.flatMap(mentionedIds)])]
    .filter(id => isPageId(id) && !have.has(id)).slice(0, MAX_NODES)
  const nodes = await treeEntries(db, r, ids)
  const found = new Set(nodes.map(n => n.id))
  const visible = new Set([...have, ...found])
  const cards = await cardProps(db, onCanvas.pages.filter(id => visible.has(id)).slice(0, MAX_NODES))
  return { lists, nodes, missing: ids.filter(id => !found.has(id)), includes, files, cards, views }
}

/** Covers and descriptions of pages the reader may see. */
async function cardProps(db: DB, ids: string[]) {
  const keys = { [SYS.cover]: 'cover', [SYS.description]: 'description' } as const
  const rows = (await Promise.all(chunk(ids, 1.1).map(c =>
    db.select({ id: t.propValue.pageId, key: t.propValue.propertyId, value: t.propValue.valueJson }).from(t.propValue)
      .where(and(inArray(t.propValue.pageId, c), inArray(t.propValue.propertyId, Object.keys(keys))))))).flat()
  const out: PageExtra['cards'] = {}
  for (const { id, key, value } of rows) (out[id] ??= {})[keys[key as keyof typeof keys]] = JSON.parse(value)
  return out
}

/** Pages a member's relation properties point at. */
const relatedIds = (props: Props | undefined) =>
  Object.entries(props ?? {}).flatMap(([k, v]) => !k.startsWith('sys.') && Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** Included pages, one query per level of nesting. Same rules as the client's own loader (client/compose.ts). */
async function loadIncludes(db: DB, r: Reader, body: string) {
  const out: Record<string, IncludeTarget> = {}
  let want = includedIds(body)
  while (want.length) {
    const ids = want.filter(id => isPageId(id) && !out[id]).slice(0, MAX_EXPANSIONS - Object.keys(out).length)
    if (!ids.length) break
    const rows = await db.select({ id: t.page.id, kind: t.page.kind, model: t.page.contentModel, body: t.content.body }).from(t.page)
      .leftJoin(t.slot, and(eq(t.slot.revId, t.page.latestRevId), eq(t.slot.role, 'main')))
      .leftJoin(t.content, eq(t.content.sha1, t.slot.contentSha1))
      .where(and(inArray(t.page.id, ids), isNull(t.page.deletedAt), accessWhere(r, VIEW)))
    const byId = new Map(rows.map(row => [row.id, row]))
    want = []
    for (const id of ids) {
      const row = byId.get(id)
      out[id] = !row ? { error: '嵌入的页面不存在或无权查看' }
        : row.kind === 'collection' ? { error: '不能嵌入集合，请改用 ::view 嵌入它的视图' }
        : { model: row.model, body: row.body ?? '' }
      if (row?.kind === 'page' && row.model === 'markdown') want.push(...includedIds(row.body ?? ''))
    }
  }
  return out
}
