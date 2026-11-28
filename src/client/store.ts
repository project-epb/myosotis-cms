import { useSyncExternalStore } from 'react'
import { api, type TreeNode } from './api'

// Tiny global store for the page tree. The tree doubles as the title cache for mentions and pickers.

let tree: TreeNode[] = []
let loaded = false
const listeners = new Set<() => void>()
const emit = () => listeners.forEach(l => l())

export async function refreshTree() {
  tree = await api<TreeNode[]>('/api/tree')
  loaded = true
  emit()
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

export function getTree() { return tree }
export function titleOf(id: string): string | null {
  return tree.find(n => n.id === id)?.title ?? null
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

/** Breadcrumb ancestors, root first. */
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
