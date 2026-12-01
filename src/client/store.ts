import { useSyncExternalStore } from 'react'
import { ulid } from 'ulid'
import { api, type TreeNode } from './api'
import type { BodyFont } from '@/shared/model'

// Tiny global store for the current workspace and its page tree. The tree doubles as the title cache for
// mentions and pickers.

export interface WorkspaceInfo {
  id: string, name: string, icon: string | null, alias: string | null, role: 'owner' | 'member' | 'guest'
  /** Typography of this workspace's pages, in the admin as on its public site. */
  font: BodyFont, mentionIcons: boolean
}

let workspaces: WorkspaceInfo[] = []
let current: string | null = null
let tree: TreeNode[] = []
let loaded = false
const listeners = new Set<() => void>()
const emit = () => listeners.forEach(l => l())
const WS_KEY = 'workspace'

export async function loadWorkspaces() {
  workspaces = await api<WorkspaceInfo[]>('/api/workspaces')
  const saved = current ?? localStorage.getItem(WS_KEY)
  current = workspaces.find(w => w.id === saved)?.id ?? workspaces[0]?.id ?? null
  emit()
}

/** `/api/workspaces/<current><path>`; only valid once the workspaces are loaded. */
export function wsApi(path: string) {
  if (!current) throw new Error('工作区还没有加载')
  return `/api/workspaces/${current}${path}`
}
export const currentWorkspace = () => current

export async function switchWorkspace(id: string) {
  if (id === current) return
  current = id
  localStorage.setItem(WS_KEY, id)
  tree = []
  loaded = false
  emit()
  await refreshTree()
}

export async function refreshTree() {
  if (!current) await loadWorkspaces()
  if (!current) return
  const ws = current
  const next = await api<TreeNode[]>(wsApi('/tree'))
  // A switch while this was in flight wins.
  if (ws !== current) return
  tree = next
  loaded = true
  emit()
}

const bySortKey = (a: TreeNode, b: TreeNode) => a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0

/**
 * Apply one entry pushed by the live hub after a save, instead of refetching the whole tree. Returns false
 * when it cannot (a page this tree does not hold yet: the viewer's level on it is unknown); refetch then.
 */
export function patchTreeNode(node: TreeNode): boolean {
  if (node.workspaceId !== current) return true
  const old = tree.find(n => n.id === node.id)
  if (!old) return false
  tree = tree.map(n => n.id === node.id ? { ...node, access: old.access } : n).sort(bySortKey)
  emit()
  return true
}

/** Optimistic local title change so the sidebar follows typing without a round trip. */
export function setLocalTitle(id: string, title: string) {
  tree = tree.map(n => n.id === id ? { ...n, title } : n)
  emit()
}

/** Optimistic icon change so the sidebar follows the page header. */
export function setLocalIcon(id: string, icon: string | null) {
  tree = tree.map(n => n.id === id ? { ...n, icon } : n)
  emit()
}

/** Apply a server-confirmed move locally; the tree is kept in sortKey order. */
export function setLocalPosition(id: string, parentId: string | null, sortKey: string) {
  tree = tree.map(n => n.id === id ? { ...n, parentId, sortKey } : n).sort((a, b) => a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0)
  emit()
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function useTree() {
  return useSyncExternalStore(subscribe, () => tree)
}
export function useTreeLoaded() {
  return useSyncExternalStore(subscribe, () => loaded)
}
export function useWorkspaces() {
  return useSyncExternalStore(subscribe, () => workspaces)
}
export function useCurrentWorkspace(): WorkspaceInfo | null {
  return useSyncExternalStore(subscribe, () => workspaces.find(w => w.id === current) ?? null)
}

export function getTree() { return tree }
export function titleOf(id: string): string | null {
  return tree.find(n => n.id === id)?.title ?? null
}

// Optimistic creation: the page shows up and opens at once; its draft waits for the server via
// pendingCreate before loading. A failed create takes the page back out of the tree.
const pending = new Map<string, Promise<unknown>>()
export function pendingCreate(id: string) { return pending.get(id) }
export function createPageOptimistic(parentId: string | null, kind: 'page' | 'collection', title = ''): string {
  const id = ulid()
  const parent = parentId ? tree.find(n => n.id === parentId) : undefined
  const workspaceId = current!
  tree = [...tree, { id, parentId, workspaceId, kind, title, sortKey: ulid(), memberAccess: parent?.memberAccess ?? 0, isPublic: parent?.isPublic ?? false, access: 3, icon: null, bodyLen: 0, updatedAt: Date.now() }]
  emit()
  const req = api('/api/pages', { body: { id, parentId, workspaceId, kind, title } })
    .catch(e => { tree = tree.filter(n => n.id !== id); emit(); throw e })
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

/** Breadcrumb ancestors, root first (those the viewer can see). */
export function ancestors(id: string): TreeNode[] {
  const byId = new Map(tree.map(n => [n.id, n]))
  const out: TreeNode[] = []
  let cur = byId.get(id)?.parentId
  while (cur) {
    const n = byId.get(cur)
    if (!n) break
    out.unshift(n)
    cur = n.parentId
  }
  return out
}
