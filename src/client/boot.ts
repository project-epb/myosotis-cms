import { api, type TreeNode } from './api'
import { applyInstance, type InstanceInfo } from './instance'
import { applyMe, type Me } from './me'
import { applyPrefs, type Prefs } from './prefs'
import { applyBoot, savedWorkspace, type ListAnswer, type WorkspaceInfo } from './store'

interface BootData {
  instance: InstanceInfo, me: Me, prefs: Prefs
  workspaces: WorkspaceInfo[], current: string, tree: ListAnswer, nodes: TreeNode[], css: string | null
}

let request: Promise<void> | null = null

/**
 * What the admin shell needs to start, read once per tab (spec: 2026-12-24-page-load). The page being opened is
 * named so its workspace becomes the current one. A failure (signed out, offline) lets the next caller try again.
 */
export function boot(): Promise<void> {
  if (!request) {
    const query = new URLSearchParams()
    const ws = savedWorkspace(), page = /^\/p\/([0-9A-Z]{26})/.exec(location.pathname)?.[1]
    if (ws) query.set('ws', ws)
    if (page) query.set('page', page)
    request = api<BootData>(`/api/boot?${query}`).then(b => {
      applyInstance(b.instance)
      applyMe(b.me)
      applyPrefs(b.prefs)
      applyBoot(b)
    })
    request.catch(() => { request = null })
  }
  return request
}
