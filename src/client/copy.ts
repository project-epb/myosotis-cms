import type { CopyPlan } from '@/shared/copy'
import { api } from './api'

// Copying a page with everything below it (spec: 2026-12-28-copy-pages). The browser asks for a batch at
// a time: one Worker request may only do so much.

type Progress = (done: number, of: number) => void

export const planCopy = (id: string) => api<CopyPlan>(`/api/pages/${id}/copy`)

/** Returns the id of the copy. When it fails, what was made is removed again. */
export async function copyPages(id: string, to: { parentId: string | null, workspaceId: string }, progress: Progress): Promise<string> {
  const { ticket, root, pages, views } = await api<{ ticket: string, root: string, pages: string[], views: string[] }>(`/api/pages/${id}/copy`, { body: to })
  try {
    for (let at = 0; at < pages.length;) {
      progress(at, pages.length)
      at = (await api<{ done: number }>('/api/copies', { body: { ticket, pages, views, at } })).done
    }
  } catch (e) {
    await api('/api/copies/undo', { body: { ticket } }).catch(() => { throw new Error(`${e instanceof Error ? e.message : '复制失败'}。已经复制的部分没能清理，请在目标位置手动删除`) })
    throw e
  }
  return root
}
