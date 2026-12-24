import { contentModelOf, isPageId, type Props } from '@/shared/model'
import type { IncludeLoader, IncludeTarget } from '@/shared/include'
import { api, ApiError } from './api'
import { currentWorkspace, nodeOf, requestNodes } from './store'

// Included pages for the admin's live preview. Keyed by the page's updatedAt from the tree, so an edit to a
// template shows up in every page that includes it once the tree hears of it.
const cache = new Map<string, Promise<IncludeTarget>>()

const NOT_FOUND = { error: '嵌入的页面不存在或无权查看' }

async function fetchTarget(id: string): Promise<IncludeTarget> {
  try {
    const p = await api<{ page: { kind: string, workspaceId: string }, slots: { main?: string, props?: Props } }>(`/api/pages/${encodeURIComponent(id)}`)
    // Same rule as the server (core/compose.ts): only pages of the same workspace.
    if (p.page.workspaceId !== currentWorkspace()) return NOT_FOUND
    if (p.page.kind === 'collection') return { error: '不能嵌入集合，请改用 ::view 嵌入它的视图' }
    return { model: contentModelOf(p.slots.props), body: p.slots.main ?? '' }
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 403)) return NOT_FOUND
    throw e
  }
}

const keyOf = (id: string) => `${id}:${nodeOf(id)?.updatedAt ?? ''}`
/** Included pages an opened page brought along with their entries; keyed by those, so an older copy never stands in for a newer page. */
export function applyIncludes(found: Record<string, IncludeTarget>, entries: { id: string, updatedAt: number }[]) {
  const at = new Map(entries.map(e => [e.id, e.updatedAt]))
  for (const [id, target] of Object.entries(found)) cache.set(`${id}:${at.get(id) ?? ''}`, Promise.resolve(target))
}

export const adminIncludeLoader: IncludeLoader = id => {
  if (!isPageId(id)) return Promise.resolve(NOT_FOUND)
  requestNodes([id])
  const key = keyOf(id)
  if (!cache.has(key)) {
    const p = fetchTarget(id)
    cache.set(key, p)
    p.catch(() => cache.delete(key))
  }
  return cache.get(key)!
}
