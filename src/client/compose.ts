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
    return { id, model: contentModelOf(p.slots.props), body: p.slots.main ?? '' }
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 403)) return NOT_FOUND
    throw e
  }
}

/** The page id an include names: an id, else a slug of the current workspace (asked of the server, once). */
const resolved = new Map<string, Promise<string | null>>()
export function resolveRef(ref: string): Promise<string | null> {
  if (isPageId(ref)) return Promise.resolve(ref)
  const key = `${currentWorkspace()}:${ref}`
  if (!resolved.has(key)) {
    const p = api<{ id: string }>(`/api/workspaces/${encodeURIComponent(currentWorkspace() ?? '')}/resolve/${encodeURIComponent(ref)}`)
      .then(r => r.id, e => { if (e instanceof ApiError && e.status === 404) return null; resolved.delete(key); throw e })
    resolved.set(key, p)
  }
  return resolved.get(key)!
}

export const adminIncludeLoader: IncludeLoader = async ref => {
  const id = await resolveRef(ref)
  if (!id) return { error: `找不到引用的页面「${ref}」` }
  requestNodes([id])
  const key = `${id}:${nodeOf(id)?.updatedAt ?? ''}`
  if (!cache.has(key)) {
    const p = fetchTarget(id)
    cache.set(key, p)
    p.catch(() => cache.delete(key))
  }
  return cache.get(key)!
}
