import { readOnlyNow, refuseEdit } from './readOnly'
import { useEffect, useSyncExternalStore } from 'react'
import { ulid } from 'ulid'
import { api, type TreeNode } from './api'
import { CHILDREN_CAP, type BodyFont, type Props } from '@/shared/model'

// Tiny global store for the current workspace and what this tab knows of its pages. Pages are read on demand
// (D1 bills rows read): the sidebar loads one parent's children at a time, and titles for mentions, relations
// and settings come by id, batched. `nodes` is a sparse cache of tree entries; `lists` holds the children lists
// loaded so far, by parent (ROOT for the top level).

export interface WorkspaceInfo {
  id: string, name: string, icon: string | null, alias: string | null, role: 'owner' | 'member' | 'guest'
  /** Typography of this workspace's pages, in the admin as on its public site. */
  font: BodyFont, mentionIcons: boolean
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
/** The workspace's collections (embed and relation pickers); null until asked for, and after a reread. */
let collections: TreeNode[] | null = null
const loading = new Set<string>()
/** Lists and entries that came from this browser's copy (localCopy.ts) and the server has not confirmed yet. */
let staleLists = new Set<string>(), staleNodes = new Set<string>()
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
export function applyBoot(b: { workspaces: WorkspaceInfo[], current: string, tree: ListAnswer, nodes: TreeNode[], css: string | null }, copy: boolean) {
  workspaces = b.workspaces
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
    lists.set(key, { ids: l.nodes.map(n => n.id), next: l.next, limit: l.parent && nodes.get(l.parent)?.kind === 'collection' ? MEMBER_PAGE : CHILD_PAGE })
  }
}

/** `/api/workspaces/<current><path>`; only valid once the workspaces are loaded. */
export function wsApi(path: string) {
  if (!current) throw new Error('工作区还没有加载')
  return `/api/workspaces/${current}${path}`
}
export const currentWorkspace = () => current
export const currentWorkspaceInfo = () => workspaces.find(w => w.id === current) ?? null

export async function switchWorkspace(id: string) {
  if (id === current) return
  current = id
  localStorage.setItem(WS_KEY, id)
  nodes = new Map(); lists = new Map(); missing = new Set(); chains = new Map(); collections = null; loading.clear(); staleLists = new Set(); staleNodes = new Set()
  emit()
  await refreshTree()
}

const bySortKey = (a: string, b: string) => {
  const ka = nodes.get(a)?.sortKey ?? '', kb = nodes.get(b)?.sortKey ?? ''
  return ka < kb ? -1 : ka > kb ? 1 : 0
}
function remember(found: TreeNode[]) {
  for (const n of found) { nodes.set(n.id, { ...n, access: n.access ?? nodes.get(n.id)?.access }); missing.delete(n.id); staleNodes.delete(n.id) }
}
/** Entries from the local copy fill gaps only. */
function rememberCopy(found: TreeNode[]) {
  for (const n of found) if (!nodes.has(n.id)) { nodes.set(n.id, n); staleNodes.add(n.id) }
}

export interface ListAnswer { parent: string | null, nodes: TreeNode[], next: string | null }

/**
 * Load lists (each from its start unless `after` is given); `append` adds to what a list already holds. A list
 * already on its way is skipped unless `force` (a reread after a change must not reuse an answer from before it).
 */
async function loadLists(all: { parent: string | null, after?: string | null, limit: number }[], append = false, force = false) {
  const reqs = force ? all : all.filter(r => !loading.has('list:' + keyOf(r.parent)))
  if (!current || !reqs.length) return
  const ws = current
  const marks = reqs.map(r => 'list:' + keyOf(r.parent))
  marks.forEach(m => loading.add(m))
  const { lists: got } = await api<{ lists: ListAnswer[] }>(wsApi('/tree'), { body: { lists: reqs.map(r => ({ parent: r.parent, after: r.after ?? null, limit: r.limit })) } })
    .finally(() => marks.forEach(m => loading.delete(m)))
  // A switch while this was in flight wins.
  if (ws !== current) return
  got.forEach((l, i) => {
    remember(l.nodes)
    const key = keyOf(l.parent)
    const before = lists.get(key)
    const ids = append && before ? [...before.ids, ...l.nodes.map(n => n.id).filter(id => !before.ids.includes(id))] : l.nodes.map(n => n.id)
    lists.set(key, { ids, next: l.next, limit: before?.limit ?? reqs[i].limit })
    staleLists.delete(key)
  })
  emit()
}

/** The top level and every expanded page, as the sidebar shows them. */
export async function loadTree(open: Iterable<string>) {
  if (!current) await loadWorkspaces()
  if (!current) return
  const reqs = [...(lists.has(ROOT) ? [] : [{ parent: null as string | null, limit: CHILD_PAGE }]), ...openLists(open)]
  await loadLists(reqs)
}
/** Lists not loaded yet for these expanded pages; one request carries at most 100 lists. */
function openLists(open: Iterable<string>) {
  return [...open].filter(id => !lists.has(id)).slice(0, 99).map(id => ({ parent: id, limit: nodes.get(id)?.kind === 'collection' ? MEMBER_PAGE : CHILD_PAGE }))
}
/** Load the lists down to a page being opened (its ancestors, expanded by the sidebar following it) in one request. */
export async function loadChain(ids: string[]) {
  const reqs = openLists(ids)
  if (reqs.length) await loadLists(reqs)
}

/**
 * Reread what this tab holds after a change a pushed entry cannot carry (create, move, delete, an access
 * cascade, a reconnect): every loaded list from its start, and the pages known only by id.
 */
export async function refreshTree() {
  if (!current) await loadWorkspaces()
  if (!current) return
  const reqs = [...lists.entries()].map(([key, l]) => ({ parent: key === ROOT ? null : key, limit: Math.min(REREAD_MAX, Math.max(l.limit, l.ids.length)) }))
  if (!lists.has(ROOT)) reqs.unshift({ parent: null, limit: CHILD_PAGE })
  collections = null
  const listed = new Set([...lists.values()].flatMap(l => l.ids))
  const loose = [...nodes.keys()].filter(id => !listed.has(id))
  await Promise.all([loadLists(reqs, false, true), loose.length ? fetchNodes(loose) : null])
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
    const part = ids.slice(i, i + 500)
    const found = await api<TreeNode[]>(wsApi('/pages'), { body: { ids: part } })
    if (ws !== current) return
    remember(found)
    const got = new Set(found.map(n => n.id))
    for (const id of part) if (!got.has(id)) { missing.add(id); nodes.delete(id) }
  }
  emit()
}
/** Ask for entries of `ids` not known yet; requests made in the same tick go out together. */
export function requestNodes(ids: Iterable<string>) {
  for (const id of ids) if (id && !nodes.has(id) && !missing.has(id) && !loading.has(id)) { queued.add(id); loading.add(id) }
  if (!queued.size || flushTimer) return
  flushTimer = setTimeout(() => {
    const batch = [...queued]
    queued = new Set(); flushTimer = null
    void fetchNodes(batch).finally(() => batch.forEach(id => loading.delete(id)))
  }, 0)
}

/** A page's entry: undefined while unknown (it is being fetched), null when gone or not visible. */
export function nodeOf(id: string): TreeNode | null | undefined {
  return nodes.get(id) ?? (missing.has(id) ? null : undefined)
}
/** A page's title for chips and mentions: null when gone or not visible, undefined while loading. */
export function titleOf(id: string): string | null | undefined {
  const n = nodeOf(id)
  return n === undefined || n === null ? n : n.title
}
/** What the payload of an opened page brought along, and where the page sits. */
export function rememberPage(id: string, ancestors: TreeNode[], extra?: { nodes: TreeNode[], missing: string[], lists: ListAnswer[] }, copy = false) {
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
  emit()
}
/** Ancestor ids of a page opened in this tab, root first; undefined until its payload has loaded. */
export function chainOf(id: string) { return chains.get(id) }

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
  const l = lists.get(keyOf(parentId))
  return l ? { ...l, nodes: l.ids.map(id => nodes.get(id)).filter((n): n is TreeNode => !!n) } : null
}
export function useChildren(parentId: string | null, opts: { limit?: number, enabled?: boolean } = {}) {
  useTreeVersion()
  const enabled = opts.enabled ?? true
  const key = keyOf(parentId)
  useEffect(() => {
    if (!enabled || lists.has(key) || !current) return
    void loadLists([{ parent: parentId, limit: opts.limit ?? CHILD_PAGE }])
  }, [key, enabled])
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
      .then(found => { if (ws !== current) return; remember(found); collections = found; emit() })
      .finally(() => loading.delete('collections'))
  }, [enabled, collections === null])
  return collections ?? []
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

// ---- local changes, applied before the server confirms ----

function setNode(id: string, patch: Partial<TreeNode>) {
  const n = nodes.get(id)
  if (!n) return
  nodes.set(id, { ...n, ...patch })
}
function bumpChildren(parentId: string | null, by: number) {
  const p = parentId ? nodes.get(parentId) : undefined
  // At the cap the real number is unknown, so one fewer may still be over it.
  if (p && p.children < CHILDREN_CAP) setNode(p.id, { children: Math.max(0, p.children + by) })
}
/** Put `id` into its parent's loaded list at its sortKey (a list not loaded yet will bring it when it loads). */
function place(id: string, parentId: string | null) {
  const l = lists.get(keyOf(parentId))
  if (!l || l.ids.includes(id)) return
  const ids = [...l.ids, id].sort(bySortKey)
  // A page sorting past the last loaded one belongs to a later page of the list.
  if (l.next && ids.at(-1) === id) return
  lists.set(keyOf(parentId), { ...l, ids })
}
function unplace(id: string, parentId: string | null) {
  const l = lists.get(keyOf(parentId))
  if (l) lists.set(keyOf(parentId), { ...l, ids: l.ids.filter(x => x !== id) })
}

/**
 * Apply one entry pushed by the live hub after a save. Returns false when this tab needs a reread instead: a
 * page it does not hold under a list it shows (a new page; the viewer's level on it is unknown).
 */
export function patchTreeNode(node: Omit<TreeNode, "children">): boolean {
  if (node.workspaceId !== current) return true
  const old = nodes.get(node.id)
  if (!old) return !lists.has(keyOf(node.parentId))
  nodes.set(node.id, { ...node, children: old.children, access: old.access })
  if (old.parentId !== node.parentId) { unplace(node.id, old.parentId); place(node.id, node.parentId) }
  else if (old.sortKey !== node.sortKey) { const l = lists.get(keyOf(node.parentId)); if (l) lists.set(keyOf(node.parentId), { ...l, ids: [...l.ids].sort(bySortKey) }) }
  emit()
  return true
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
  if (n.parentId !== parentId) { bumpChildren(n.parentId, -1); bumpChildren(parentId, 1) }
  unplace(id, n.parentId)
  setNode(id, { parentId, sortKey })
  place(id, parentId)
  emit()
}

// Optimistic creation: the page shows up and opens at once; its draft waits for the server via
// pendingCreate before loading. A failed create takes the page back out of the tree.
const pending = new Map<string, Promise<unknown>>()
export function pendingCreate(id: string) { return pending.get(id) }
/** `model`: a React component or style page, starting from its template, or an empty canvas. `properties`: a member's first values, by property id. */
export function createPageOptimistic(parentId: string | null, kind: 'page' | 'collection', title = '', model?: 'tsx' | 'css' | 'canvas' | 'slides', properties?: Props): string {
  // Nothing to open: the caller goes no further.
  if (refuseEdit()) throw new Error('read-only')
  const id = ulid()
  const parent = parentId ? nodes.get(parentId) : undefined
  const workspaceId = current!
  nodes.set(id, { id, parentId, workspaceId, kind, title, sortKey: ulid(), memberAccess: parent?.memberAccess ?? 0, isPublic: parent?.isPublic ?? false, access: 3, icon: null, bodyLen: 0, contentModel: model ?? 'markdown', updatedAt: Date.now(), children: 0 })
  bumpChildren(parentId, 1)
  // New pages go last among their siblings.
  const l = lists.get(keyOf(parentId))
  if (l && !l.next) lists.set(keyOf(parentId), { ...l, ids: [...l.ids, id] })
  emit()
  const req = api('/api/pages', { body: { id, parentId, workspaceId, kind, title, model, properties } })
    .catch(e => { nodes.delete(id); unplace(id, parentId); bumpChildren(parentId, -1); emit(); throw e })
    .finally(() => { pending.delete(id); void refreshTree() })
  pending.set(id, req)
  return id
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
