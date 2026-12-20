import { contentModelOf, type Props } from '@/shared/model'
import type { IncludeLoader, IncludeTarget } from '@/shared/include'
import { api, ApiError } from './api'
import { currentWorkspace, nodeOf, requestNodes } from './store'

// Included pages for the admin's live preview. Keyed by the page's updatedAt from the tree, so an edit to a
// template shows up in every page that includes it once the tree hears of it.
const cache = new Map<string, Promise<IncludeTarget>>()

async function fetchTarget(id: string): Promise<IncludeTarget> {
  try {
    const p = await api<{ page: { kind: string, workspaceId: string }, slots: { main?: string, props?: Props } }>(`/api/pages/${encodeURIComponent(id)}`)
    // Same rule as the server (core/compose.ts): only pages of the same workspace.
    if (p.page.workspaceId !== currentWorkspace()) return { error: '嵌入的页面不存在或无权查看' }
    if (p.page.kind === 'collection') return { error: '不能嵌入集合，请改用 ::view 嵌入它的视图' }
    return { model: contentModelOf(p.slots.props), body: p.slots.main ?? '' }
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 403)) return { error: '嵌入的页面不存在或无权查看' }
    throw e
  }
}

export const adminIncludeLoader: IncludeLoader = id => {
  requestNodes([id])
  const key = `${id}:${nodeOf(id)?.updatedAt ?? ''}`
  if (!cache.has(key)) {
    const p = fetchTarget(id)
    cache.set(key, p)
    p.catch(() => cache.delete(key))
  }
  return cache.get(key)!
}
