import { readOnlyNow } from './readOnly'
import { useEffect, useSyncExternalStore } from 'react'
import { api, movePage, type MoveTarget, type TreeNode } from './api'
import { heardSince, type LiveMessage } from './live'
import { levelIn, rereadSoon } from './liveRows'
import { emojiUrl, type EmojiStyle } from '@/shared/emoji-style'
import { CHILDREN_CAP, type BodyFont } from '@/shared/model'

// Tiny global store for the current workspace and what this tab knows of its pages. Pages are read on demand
// (D1 bills rows read): the sidebar loads one parent's children at a time, and titles for mentions, relations
// and settings come by id, batched. `nodes` is a sparse cache of tree entries; `lists` holds the children lists
// loaded so far, by parent (ROOT for the top level).

export interface WorkspaceInfo {
  id: string, name: string, icon: string | null, alias: string | null, role: 'owner' | 'member' | 'guest'
  /** Typography of this workspace's pages, in the admin as on its public site. */
  font: BodyFont, mentionIcons: boolean
  /** How the emoji in its icons are drawn. */
  emojiStyle: EmojiStyle
  /** The style page used as global CSS. */
  cssPageId: string | null
}

export interface ChildList {
  ids: string[]
  /** sortKey to continue after; null when everything is loaded. */
  next: string | null
  /** Rows asked for per request (collections list fewer members in the sidebar). */
  limit: number
}

const ROOT = ''
const keyOf = (parentId: string | null) => parentId ?? ROOT
/** Children per request, and members of a collection per request in the sidebar. */
export const CHILD_PAGE = 100, MEMBER_PAGE = 50
/** A refresh rereads each loaded list from its start, at most this many entries. */
const REREAD_MAX = 500

let workspaces: WorkspaceInfo[] = []
let current: string | null = null
let nodes = new Map<string, TreeNode>()
let lists = new Map<string, ChildList>()
/** Ids asked for by id that the server did not return: deleted, or not visible to this reader. */
let missing = new Set<string>()
/** Ancestor ids of pages opened in this tab, root first (from the page payload). */
let chains = new Map<string, string[]>()
/** The workspace's collections (embed and relation pickers); null until asked for, and once there may be others. */
let collections: string[] | null = null
const loading = new Set<string>()
/** Lists and entries that came from this browser's copy (localCopy.ts) and the server has not confirmed yet. */
let staleLists = new Set<string>(), staleNodes = new Set<string>()
/** Pages only this browser has (newPages.ts), in no list or count of the server's. `aside`: not shown where they belong. */
const unsent = new Map<string, UnsentNode>()
interface UnsentNode extends TreeNode { aside: boolean }
let version = 0
const listeners = new Set<() => void>()
const emit = () => { version++; listeners.forEach(l => l()) }
const WS_KEY = 'workspace'

export async function loadWorkspaces() {
  workspaces = await api<WorkspaceInfo[]>('/api/workspaces')
  const saved = current ?? localStorage.getItem(WS_KEY)
  current = workspaces.find(w => w.id === saved)?.id ?? workspaces[0]?.id ?? null
  emit()
}

export const savedWorkspace = () => localStorage.getItem(WS_KEY)
/** The global CSS as of its page's `updatedAt`. */
let globalCss: { pageId: string, updatedAt: number, css: string | null } | null = null
/** The global CSS read at start, while its page is still the one it was read from. */
export const bootCss = (pageId: string, updatedAt: number | undefined) =>
  globalCss && globalCss.pageId === pageId && globalCss.updatedAt === updatedAt ? globalCss : null

/** What the tab starts with (boot.ts); `copy` when it comes from this browser and the server's is on its way. */
export function applyBoot(b: { workspaces: WorkspaceInfo[], current: string, tree: ListAnswer, nodes: TreeNode[], css: string | null, me: { id: string } }, copy: boolean, at: number) {
  workspaces = b.workspaces
  me = b.me.id
  // Switched to another workspace before the server answered: its lists are not this one's.
  if (current && current !== b.current && workspaces.some(w => w.id === current)) { emit(); return }
  // Opening a page of another workspace moves there for good, as following a link to it does.
  if (b.current !== savedWorkspace()) localStorage.setItem(WS_KEY, b.current)
  current = b.current
  if (copy) rememberCopy(b.nodes)
  else remember(b.nodes)
  const page = workspaces.find(w => w.id === current)?.cssPageId
  const node = page ? nodes.get(page) : undefined
  globalCss = node ? { pageId: node.id, updatedAt: node.updatedAt, css: b.css } : null
  bringLists([b.tree], copy)
  if (!copy) replay(at)
  emit()
}
/** Lists that came along with something else. A list already held stays, unless it is from the local copy: it may have more pages, or local changes. */
function bringLists(got: ListAnswer[], copy: boolean) {
  for (const l of got) {
    if (copy) rememberCopy(l.nodes)
    else remember(l.nodes)
    const key = keyOf(l.parent)
    if (lists.has(key) && (copy || !staleLists.has(key))) continue
    if (copy) staleLists.add(key)
    else staleLists.delete(key)
    lists.set(key, { ids: l.nodes.map(n => n.id), next: l.next, limit: pageSize(l.parent) })
  }
}

/** `/api/workspaces/<current><path>`; only valid once the workspaces are loaded. */
export function wsApi(path: string) {
  if (!current) throw new Error('工作区还没有加载')
  return `/api/workspaces/${current}${path}`
}
export const currentWorkspace = () => current
export const currentWorkspaceInfo = () => workspaces.find(w => w.id === current) ?? null

export const roleIn = (workspaceId: string | null) => workspaces.find(w => w.id === workspaceId)?.role

export async function switchWorkspace(id: string) {
  if (id === current) return
  current = id
  localStorage.setItem(WS_KEY, id)
  nodes = new Map(); lists = new Map(); missing = new Set(); chains = new Map(); collections = null; loading.clear(); staleLists = new Set(); staleNodes = new Set(); readAt = new Map()
  emit()
  await refreshTree()
}

const bySortKey = (a: string, b: string) => {
  const ka = nodes.get(a)?.sortKey ?? '', kb = nodes.get(b)?.sortKey ?? ''
  return ka < kb ? -1 : ka > kb ? 1 : 0
}
function remember(found: TreeNode[]) {
  for (const n of found) { nodes.set(n.id, { ...n, access: n.access ?? nodes.get(n.id)?.access }); missing.delete(n.id); staleNodes.delete(n.id); readAt.set(n.id, Date.now()) }
}
/** Entries from the local copy fill gaps only. */
function rememberCopy(found: TreeNode[]) {
  for (const n of found) if (!nodes.has(n.id)) { nodes.set(n.id, n); staleNodes.add(n.id) }
}

const pageSize = (parentId: string | null) => parentId && nodes.get(parentId)?.kind === 'collection' ? MEMBER_PAGE : CHILD_PAGE
/** Lists one request may name. */
const MAX_LISTS = 100

export interface ListAnswer { parent: string | null, nodes: TreeNode[], next: string | null }

/**
 * Load lists (each from its start unless `after` is given); `append` adds to what a list already holds. A list
 * already on its way is skipped unless `force` (a reread after a change must not reuse an answer from before it).
 */
async function loadLists(all: { parent: string | null, after?: string | null, limit: number }[], append = false, force = false) {
  const reqs = force ? all : all.filter(r => !loading.has('list:' + keyOf(r.parent)))
  if (!current || !reqs.length) return
  if (reqs.length > MAX_LISTS) {
    const parts = []
    for (let i = 0; i < reqs.length; i += MAX_LISTS) parts.push(loadLists(reqs.slice(i, i + MAX_LISTS), append, force))
    await Promise.all(parts)
    return
  }
  const ws = current, at = Date.now()
  const marks = reqs.map(r => 'list:' + keyOf(r.parent))
  marks.forEach(m => loading.add(m))
  const { lists: got } = await api<{ lists: ListAnswer[] }>(wsApi('/tree'), { body: { lists: reqs.map(r => ({ parent: r.parent, after: r.after ?? null, limit: r.limit })) } })
    .finally(() => marks.forEach(m => loading.delete(m)))
  // A switch while this was in flight wins.
  if (ws !== current) return
  got.forEach((l, i) => {
    remember(l.nodes)
    const key = keyOf(l.parent)
    // Of a page that is gone: an empty list kept for it would still be there when it comes back.
    if (missing.has(key)) return
    const before = lists.get(key)
    const ids = append && before ? [...before.ids, ...l.nodes.map(n => n.id).filter(id => !before.ids.includes(id))] : l.nodes.map(n => n.id)
    lists.set(key, { ids, next: l.next, limit: before?.limit ?? reqs[i].limit })
    staleLists.delete(key)
  })
  replay(at)
  emit()
}

/** The top level and every expanded page, as the sidebar shows them. */
export async function loadTree(open: Iterable<string>) {
  if (!current) await loadWorkspaces()
  if (!current) return
  const reqs = [...(lists.has(ROOT) ? [] : [{ parent: null as string | null, limit: CHILD_PAGE }]), ...openLists(open)]
  await loadLists(reqs)
}
/** Lists not loaded yet for these expanded pages. */
function openLists(open: Iterable<string>) {
  return [...open].filter(id => !lists.has(id) && askable(id)).slice(0, MAX_LISTS - 1).map(id => ({ parent: id, limit: pageSize(id) }))
}
/** Load the lists down to a page being opened (its ancestors, expanded by the sidebar following it) in one request. */
export async function loadChain(ids: string[]) {
  const reqs = openLists(ids)
  if (reqs.length) await loadLists(reqs)
}

/** How to read a loaded list again from its start. */
const again = (key: string, l: ChildList) => ({ parent: key === ROOT ? null : key, limit: Math.min(REREAD_MAX, Math.max(l.limit, l.ids.length)) })

const listedNow = () => new Set([...lists.values()].flatMap(l => l.ids))
/** Reads loaded lists again. What they no longer have may be elsewhere or gone, with all below it: read by id. */
async function reread(reqs: { parent: string | null, limit: number }[]) {
  const ws = current, before = listedNow(), dropped = new Set<string>()
  await loadLists(reqs, false, true)
  if (ws !== current) return
  for (;;) {
    const now = listedNow(), more = [...before].filter(id => nodes.has(id) && !now.has(id) && !dropped.has(id))
    if (!more.length) break
    for (const id of more) { dropped.add(id); lists.delete(id) }
  }
  if (dropped.size) await fetchNodes([...dropped])
}

/**
 * Reread all this tab holds: every loaded list from its start, and the pages known only by id. For what live messages
 * cannot tell (see applyLive); anything else must not, as D1 bills by rows read.
 */
export async function refreshTree() {
  if (!current) await loadWorkspaces()
  if (!current) return
  const reqs = [...lists.entries()].map(([key, l]) => again(key, l))
  if (!lists.has(ROOT)) reqs.unshift({ parent: null, limit: CHILD_PAGE })
  collections = null
  // It answers every doubt so far.
  doubts = noDoubts()
  settling.clear()
  counted.clear()
  const listed = listedNow()
  const loose = [...nodes.keys()].filter(id => !listed.has(id))
  await Promise.all([reread(reqs), loose.length ? fetchNodes(loose) : null])
}

/** The next page of a parent's children. */
export async function loadMore(parentId: string | null) {
  const l = lists.get(keyOf(parentId))
  const key = 'more:' + keyOf(parentId)
  if (!l?.next || loading.has(key)) return
  loading.add(key)
  try { await loadLists([{ parent: parentId, after: l.next, limit: l.limit }], true, true) } finally { loading.delete(key) }
}

// ---- pages by id, batched ----

let queued = new Set<string>()
let flushTimer: ReturnType<typeof setTimeout> | null = null
async function fetchNodes(ids: string[]) {
  if (!current) return
  const ws = current
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500), at = Date.now()
    const was = new Map(part.map(id => [id, nodes.get(id)?.parentId]))
    const found = await api<TreeNode[]>(wsApi('/pages'), { body: { ids: part } })
    if (ws !== current) return
    remember(found)
    // A list it belongs in may have been read before it was there, or was moved there.
    for (const n of found) { const from = was.get(n.id); if (from !== undefined && from !== n.parentId) unplace(n.id, from); place(n.id, n.parentId); fit(n.parentId) }
    const got = new Set(found.map(n => n.id))
    for (const id of part) if (!got.has(id)) { forget(id); missing.add(id) }
    replay(at)
  }
  emit()
}
/** Ask for entries of `ids` not known yet; requests made in the same tick go out together. */
export function requestNodes(ids: Iterable<string>) {
  for (const id of ids) if (id && !nodes.has(id) && !unsent.has(id) && !missing.has(id) && !loading.has(id)) { queued.add(id); loading.add(id) }
  if (!queued.size || flushTimer) return
  flushTimer = setTimeout(() => {
    const batch = [...queued]
    queued = new Set(); flushTimer = null
    void fetchNodes(batch).finally(() => batch.forEach(id => loading.delete(id)))
  }, 0)
}

/** A page's entry: undefined while unknown (it is being fetched), null when gone or not visible. */
export function nodeOf(id: string): TreeNode | null | undefined {
  return unsent.get(id) ?? nodes.get(id) ?? (missing.has(id) ? null : undefined)
}
/** Whether a page is `above` itself or under it, also when that is not known. */
export function mayBeBelow(id: string, above: string): boolean {
  let at: string | null | undefined = id
  for (let guard = 0; at && guard < 100; guard++) {
    if (at === above) return true
    at = nodeOf(at)?.parentId
  }
  return at !== null
}
/** A page's title for chips and mentions: null when gone or not visible, undefined while loading. */
export function titleOf(id: string): string | null | undefined {
  const n = nodeOf(id)
  return n === undefined || n === null ? n : n.title
}
/** What the payload of an opened page brought along, and where the page sits. `at`: when it was asked for; 0 for this browser's copy. */
export function rememberPage(id: string, ancestors: TreeNode[], extra?: { nodes: TreeNode[], missing: string[], lists: ListAnswer[] }, at = Date.now()) {
  const copy = !at
  const keep = copy ? rememberCopy : remember
  keep(ancestors)
  if (extra) {
    keep(extra.nodes)
    for (const m of extra.missing) {
      if (staleNodes.delete(m) && !copy) nodes.delete(m)
      if (!nodes.has(m)) missing.add(m)
    }
    bringLists(extra.lists, copy)
  }
  chains.set(id, ancestors.map(a => a.id))
  if (!copy) replay(at)
  emit()
}
/** Ancestor ids of a page opened in this tab, root first; undefined until its payload has loaded. */
export function chainOf(id: string): string[] | undefined {
  const own = unsent.get(id)
  if (!own) return chains.get(id)
  return own.aside || !own.parentId ? [] : [...chainOf(own.parentId) ?? [], own.parentId]
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
/** Re-render on any change to the page cache; read it with nodeOf, titleOf, childrenOf. */
export function useTreeVersion() {
  return useSyncExternalStore(subscribe, () => version)
}
export function useNode(id: string | null | undefined): TreeNode | null | undefined {
  useTreeVersion()
  useEffect(() => { if (id) requestNodes([id]) }, [id])
  return id ? nodeOf(id) : undefined
}
/** Entries of `ids`, fetched when unknown; read each with nodeOf / titleOf after this. */
export function useNodes(ids: string[]) {
  useTreeVersion()
  const key = ids.join(',')
  useEffect(() => { requestNodes(ids) }, [key])
}

/** Whether a parent's children were read from the server by this tab. */
export const listRead = (parentId: string | null) => lists.has(keyOf(parentId)) && !staleLists.has(keyOf(parentId))

/** A parent's children loaded so far; `limit` sets the page size the first time the list loads. */
export function childrenOf(parentId: string | null): (ChildList & { nodes: TreeNode[] }) | null {
  const l = lists.get(keyOf(parentId)), mine = parentId ? unsent.has(parentId) : false
  const own = [...unsent.values()].filter(n => n.parentId === parentId && !n.aside && (parentId || n.workspaceId === current))
  if (!l && !own.length && !mine) return null
  // Its message may have put one into the server's list already.
  const ids = (l?.ids ?? []).filter(id => !unsent.has(id))
  return { next: l?.next ?? null, limit: l?.limit ?? CHILD_PAGE, ids: [...ids, ...own.map(n => n.id)], nodes: [...ids.map(id => nodes.get(id)).filter((n): n is TreeNode => !!n), ...own] }
}
/** The server has no list for a page it does not have. */
const askable = (parentId: string | null) => !parentId || !unsent.has(parentId)
export function useChildren(parentId: string | null, opts: { limit?: number, enabled?: boolean } = {}) {
  useTreeVersion()
  const enabled = opts.enabled ?? true
  const key = keyOf(parentId)
  useEffect(() => {
    if (!enabled || lists.has(key) || !current || !askable(parentId)) return
    void loadLists([{ parent: parentId, limit: opts.limit ?? CHILD_PAGE }])
  }, [key, enabled, lists.has(key), askable(parentId)])
  return childrenOf(parentId)
}
/** The workspace's collections the reader may see, by title; fetched when first `enabled`. */
export function useCollections(enabled: boolean): TreeNode[] {
  useTreeVersion()
  useEffect(() => {
    if (!enabled || collections || loading.has('collections') || !current) return
    const ws = current
    loading.add('collections')
    void api<TreeNode[]>(wsApi('/collections'))
      .then(found => { if (ws !== current) return; remember(found); collections = found.map(n => n.id); emit() })
      .finally(() => loading.delete('collections'))
  }, [enabled, collections === null])
  return (collections ?? []).map(id => nodes.get(id)).filter((n): n is TreeNode => !!n)
}
export function useTreeLoaded() {
  useTreeVersion()
  return lists.has(ROOT)
}
export function useWorkspaces() {
  return useSyncExternalStore(subscribe, () => workspaces)
}
export function useCurrentWorkspace(): WorkspaceInfo | null {
  return useSyncExternalStore(subscribe, () => workspaces.find(w => w.id === current) ?? null)
}

const emojiStyleNow = () => currentWorkspaceInfo()?.emojiStyle ?? 'system'
/** How emoji icons are drawn in the current workspace. */
export const useEmojiStyle = () => useSyncExternalStore(subscribe, emojiStyleNow)
/** For what is drawn outside React. */
export const emojiIconUrl = (emoji: string) => emojiUrl(emojiStyleNow(), emoji)

// ---- local changes, applied before the server confirms ----

function setNode(id: string, patch: Partial<TreeNode>) {
  const own = unsent.get(id), n = nodes.get(id)
  if (own) unsent.set(id, { ...own, ...patch })
  if (n) nodes.set(id, { ...n, ...patch })
}
/** `sure`: made here, so no count read so far has it in it. */
function bumpChildren(parentId: Place, by: number, sure: boolean) {
  const p = parentId ? nodes.get(parentId) : undefined
  if (!p) return
  // At the cap the real number is unknown: one fewer may still be over it.
  if (p.children >= CHILDREN_CAP) { if (by < 0) doubt({ page: p.id }); return }
  if (!sure && Date.now() - (readAt.get(p.id) ?? 0) < FRESH_MS) doubt({ page: p.id })
  // Without children until now, so its list is known without a read.
  if (!p.children && by > 0 && !lists.has(p.id) && !staleNodes.has(p.id)) lists.set(p.id, { ids: [], next: null, limit: pageSize(p.id) })
  setNode(p.id, { children: Math.max(0, p.children + by) })
}
/** Put `id` into its parent's loaded list at its sortKey (a list not loaded yet will bring it when it loads). */
function place(id: string, parentId: string | null) {
  const l = lists.get(keyOf(parentId))
  if (!l || l.ids.includes(id)) return
  // A page sorting past the cursor belongs to a later page of the list.
  if (l.next && (nodes.get(id)?.sortKey ?? '') > l.next) return
  lists.set(keyOf(parentId), { ...l, ids: [...l.ids, id].sort(bySortKey) })
}
function unplace(id: string, parentId: string | null) {
  const l = lists.get(keyOf(parentId))
  if (l?.ids.includes(id)) lists.set(keyOf(parentId), { ...l, ids: l.ids.filter(x => x !== id) })
}

/** After pages were put into a list or taken out of it: it shows what a read of its first page would. */
function fit(parentId: string | null) {
  const key = keyOf(parentId), l = lists.get(key)
  if (!l) return
  if (l.next && l.ids.length < l.limit) doubt({ list: key })
  // The sidebar links to the rest of a collection instead of loading it.
  if (l.ids.length > l.limit && parentId && nodes.get(parentId)?.kind === 'collection') {
    const ids = l.ids.slice(0, l.limit)
    lists.set(key, { ...l, ids, next: nodes.get(ids.at(-1)!)?.sortKey ?? null })
  }
}
/** Takes a page out of everything held. */
function forget(id: string) {
  const n = nodes.get(id)
  if (n) for (const p of [n.parentId, null]) { unplace(id, p); fit(p) }
  nodes.delete(id)
  lists.delete(id)
  readAt.delete(id)
  if (collections?.includes(id)) collections = null
}

// ---- live changes ----

// The hub's messages (server/live/hub.ts) are applied to what is held, so a change does not reread the lists (spec:
// 2026-12-03-lazy-tree-and-paging, 3). What a message leaves open is a doubt, and only that is read, once changes pause.

/** The signed-in person; undefined until known. */
let me: string | undefined
/** A parent, null for the top level, or undefined for neither: in the trash, or in another workspace. */
type Place = string | null | undefined
/** When entries were read from the server. */
let readAt = new Map<string, number>()
/** The parent each page was last counted under because of a message or a change made here, and when. The same change may arrive as both. */
const counted = new Map<string, { parent: Place, at: number }>()
/** A change is in the database before its message arrives: a count read less than this ago may have it in it already. */
const FRESH_MS = 10_000

const noDoubts = () => ({ all: false, lists: new Set<string>(), pages: new Set<string>() })
let doubts = noDoubts()
const settling = rereadSoon(() => void settle())
function doubt(what: { all?: true, list?: string, page?: string }) {
  if (what.all) doubts.all = true
  if (what.list !== undefined) doubts.lists.add(what.list)
  if (what.page) doubts.pages.add(what.page)
  settling.doubt()
}
async function settle() {
  const { all, lists: some, pages } = doubts
  doubts = noDoubts()
  const reqs = [...some].flatMap(key => { const l = lists.get(key); return l ? [again(key, l)] : [] })
  if (!all && !reqs.length && !pages.size) return
  if (all) { await refreshTree().catch(() => {}); return }
  await Promise.all([reqs.length ? reread(reqs) : null, pages.size ? fetchNodes([...pages]) : null]).catch(() => {})
}

/** An answer to a request sent before a change may lack it: messages heard since are applied again on top. */
const replay = (since: number) => heardSince(since).forEach(take)

/** One message of the live hub. */
export function applyLive(m: LiveMessage) {
  // Before the start answers there is nothing to apply it to; it is replayed then.
  if (!current) return
  take(m)
  emit()
}

function take(m: LiveMessage) {
  if (m.type === 'code') return
  if (m.type === 'reconnect' || !m.pageId) { doubt({ all: true }); return }
  const id = m.pageId, node = m.node
  if (m.type === 'page') {
    // Pages below changed with it, or an older deployment sent this.
    if (!node) doubt({ all: true })
    else if (node.workspaceId !== current) return
    else if (m.created) arrive(m, node, undefined)
    else saved(m, node)
    return
  }
  if (!m.move) { doubt({ all: true }); return }
  const { from, to } = m.move
  if (from === undefined && to === undefined) return
  if (to === undefined || (node && node.workspaceId !== current)) leave(id, from, m.below)
  else if (node) arrive(m, node, from)
  else if (from !== to || m.sortKey === undefined) doubt({ all: true })
  else reordered(id, to, m.sortKey)
  // Whether a page shared with the reader alone stands at the top level depends on whether they see its parent.
  if (from !== to && (viewer().role === 'guest' || lists.get(ROOT)?.ids.some(x => nodes.get(x)?.parentId))) doubt({ list: ROOT })
}
const viewer = () => ({ id: me, role: currentWorkspaceInfo()?.role })

/** Children counts after a page went from one parent to another, once for each change however often it is heard of. */
function count(id: string, from: Place, to: Place, sure = false) {
  const held = nodes.get(id), last = counted.get(id)
  const was = held ? held.parentId : last ? last.parent : from
  if (was !== to) {
    bumpChildren(was, -1, sure)
    bumpChildren(to, 1, sure)
  } else if (!sure) {
    // Counted already, unless the count was read again since, or the page itself is known from a read.
    const since = last && last.at >= (readAt.get(id) ?? 0) ? last.at : null
    for (const p of new Set([from, to])) if (p && nodes.has(p) && (since === null || (readAt.get(p) ?? 0) > since)) doubt({ page: p })
  }
  counted.set(id, { parent: to, at: Date.now() })
}

/** A page that is new here, or has another parent. */
function arrive(m: LiveMessage, node: NonNullable<LiveMessage['node']>, from: Place) {
  const id = node.id, held = nodes.get(id), level = levelIn(m.seen, viewer())
  count(id, from, node.parentId)
  const left = [held?.parentId, from].filter(p => p !== undefined)
  for (const p of left) unplace(id, p)
  doubts.pages.delete(id)
  if (m.cascaded) doubt({ all: true })
  // Pages restored with it, which were gone until now.
  else if (from === undefined && m.below) for (const x of missing) doubt({ page: x })
  if (node.kind === 'collection' ? !held : m.below) collections = null
  if (level === 0 || level === null) {
    left.forEach(fit)
    if (level === 0) { forget(id); if (held) missing.add(id) }
    // Not listed until it is known to be theirs to see.
    else doubt({ page: id })
    return
  }
  const newer = held && held.updatedAt > node.updatedAt ? held : node
  if (!held && node.children !== undefined) readAt.set(id, Date.now())
  nodes.set(id, { ...newer, parentId: node.parentId, sortKey: node.sortKey, memberAccess: node.memberAccess, isPublic: node.isPublic, access: level, children: held?.children ?? node.children ?? 0 })
  place(id, node.parentId)
  for (const p of new Set([...left, node.parentId])) fit(p)
  // Beyond what is loaded: the list brings it.
  if (!held && !missing.has(id) && !lists.get(keyOf(node.parentId))?.ids.includes(id)) { nodes.delete(id); readAt.delete(id) }
  missing.delete(id)
}

/** A page that went to the trash or to another workspace; `below`: how many pages went along, undefined when not told. */
function leave(id: string, from: Place, below: number | undefined) {
  count(id, from, undefined)
  const gone = [id]
  if (below !== 0) {
    collections = null
    for (const n of nodes.values()) {
      let at: Place = n.parentId
      for (let guard = 0; at && at !== id && guard < 100; guard++) at = nodes.get(at)?.parentId
      if (at === id) gone.push(n.id)
      // Not all of the pages above it are known.
      else if (at !== null) { doubt({ page: n.id }); if (lists.has(n.id)) doubt({ list: n.id }) }
    }
  }
  for (const x of gone) { if (nodes.has(x)) missing.add(x); forget(x); doubts.pages.delete(x) }
}

/** A page's place among its siblings changed. */
function reordered(id: string, parentId: string | null, sortKey: string) {
  const l = lists.get(keyOf(parentId))
  if (nodes.has(id)) {
    setNode(id, { sortKey })
    unplace(id, parentId)
    place(id, parentId)
    fit(parentId)
  } else if (l && !missing.has(id) && !(l.next && sortKey > l.next)) doubt({ page: id })
}

/** A page that existed before was saved. Its place comes from moves alone: a save may have read it before one. */
function saved(m: LiveMessage, node: NonNullable<LiveMessage['node']>) {
  const id = node.id, held = nodes.get(id)
  if (!held) {
    const l = lists.get(keyOf(node.parentId)), told = !!m.seen?.users
    // Known not to be theirs to see, unless its access is what changed.
    if (missing.has(id) ? told && levelIn(m.seen, viewer()) !== 0 : l && !(l.next && node.sortKey > l.next)) {
      doubt({ page: id })
      if (node.parentId && nodes.has(node.parentId)) doubt({ page: node.parentId })
    }
    return
  }
  if (node.updatedAt < held.updatedAt) return
  let access = held.access
  if (node.memberAccess !== held.memberAccess || node.isPublic !== held.isPublic) {
    const level = levelIn(m.seen, viewer())
    if (level === 0) { forget(id); missing.add(id); return }
    if (level === null) doubt({ page: id })
    else access = level
  }
  if (node.kind === 'collection' && (held.kind !== node.kind || held.title !== node.title)) collections = null
  nodes.set(id, { ...node, parentId: held.parentId, sortKey: held.sortKey, children: held.children, access })
  // A page turned into a collection, which had no children.
  const own = lists.get(id)
  if (held.kind !== node.kind && own) lists.set(id, { ...own, limit: pageSize(id) })
}

/** Optimistic local title change so the sidebar follows typing without a round trip. */
export function setLocalTitle(id: string, title: string) {
  if (readOnlyNow()) return
  setNode(id, { title })
  emit()
}

/** Optimistic icon change so the sidebar follows the page header. */
export function setLocalIcon(id: string, icon: string | null) {
  if (readOnlyNow()) return
  setNode(id, { icon })
  emit()
}

/** Apply a server-confirmed (or optimistic) move locally; lists stay in sortKey order. */
export function setLocalPosition(id: string, parentId: string | null, sortKey: string) {
  const n = nodes.get(id)
  if (!n) return
  if (n.parentId !== parentId) count(id, n.parentId, parentId, true)
  unplace(id, n.parentId)
  setNode(id, { parentId, sortKey })
  place(id, parentId)
  fit(n.parentId)
  fit(parentId)
  emit()
}
/** Moves a page and puts it where the server says, unless a message told already: someone else may have moved it since. */
export async function moveHere(id: string, to: MoveTarget) {
  const told = () => heardSince(0).findLast(m => m.type === 'tree' && m.pageId === id)
  const before = told(), res = await movePage(id, to)
  if (told() === before && res.workspaceId === current) setLocalPosition(id, res.parentId, res.sortKey)
}
/** A page deleted here, with `below` pages under it; its message may come before or after. */
export function deletedHere(id: string, from: string | null, below: number) {
  leave(id, from, below)
  emit()
}

/** Shows a page only this browser has, or (null) no longer does. */
export function setUnsent(id: string, node: UnsentNode | null) {
  if (node) unsent.set(id, node)
  else unsent.delete(id)
  emit()
}
/** An unsent page is on the server now. `again`: it may have been there for a while, and counted among its parent's children. */
export function landed(node: TreeNode, again: boolean) {
  const { id, parentId } = node
  unsent.delete(id)
  missing.delete(id)
  if (node.workspaceId === current) {
    const told = nodes.get(id)
    if (told) nodes.set(id, { ...told, title: node.title, icon: node.icon, contentModel: node.contentModel })
    else {
      if (again) { counted.set(id, { parent: parentId, at: Date.now() }); if (parentId) doubt({ page: parentId }) }
      else count(id, undefined, parentId, true)
      const { aside: _, ...entry } = node as UnsentNode
      nodes.set(id, entry)
      place(id, parentId)
      fit(parentId)
      // Beyond what is loaded: the list brings it.
      if (lists.get(keyOf(parentId))?.next && !lists.get(keyOf(parentId))!.ids.includes(id)) nodes.delete(id)
      else if (!again && !lists.has(id)) lists.set(id, { ids: [], next: null, limit: pageSize(id) })
    }
    if (node.kind === 'collection') collections = null
  }
  emit()
}

// Recently opened pages, newest first, kept in this browser only.
const RECENT_KEY = 'recent-pages'
export function recordVisit(id: string) {
  const list = recentVisits().filter(x => x !== id)
  localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...list].slice(0, 20)))
}
export function recentVisits(): string[] {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') } catch { return [] }
}
