import { api, type TreeNode } from './api'
import { applyInstance, type InstanceInfo } from './instance'
import { clearCopies, readCopies, writeCopy } from './localCopy'
import { applyMe, type Me } from './me'
import { startNewPages } from './newPages'
import { applyPrefs, type Prefs } from './prefs'
import { applyBoot, savedWorkspace, type ListAnswer, type WorkspaceInfo } from './store'

export interface BootData {
  instance: InstanceInfo, me: Me, prefs: Prefs
  workspaces: WorkspaceInfo[], current: string, tree: ListAnswer, nodes: TreeNode[], css: string | null
}

let request: Promise<void> | null = null
/** Whose copy the tab started from, until the server says who is signed in. */
let assumed: string | null = null

const copyKey = (ws: string) => `boot:${ws}`

/** `at`: when it was asked for. */
function apply(b: BootData, copy: boolean, at = 0) {
  applyInstance(b.instance)
  applyMe(b.me)
  applyPrefs(b.prefs)
  applyBoot(b, copy, at)
  startNewPages(b.me.id, !copy)
}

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
    const at = Date.now()
    const mine = request = api<BootData>(`/api/boot?${query}`).then(async b => {
      if (assumed && assumed !== b.me.id) {
        // The copy on screen is someone else's: start over without it.
        await clearCopies()
        location.reload()
        return
      }
      assumed = null
      apply(b, false, at)
      void writeCopy(copyKey(b.current), b)
    })
    mine.catch(() => { if (request === mine) request = null })
  }
  return request
}

/** Start from this browser's copy of a workspace's shell; false when there is none, or the server was faster. */
export async function bootFromCopy(ws: string): Promise<boolean> {
  let answered = false
  const server = boot()
  void server.then(() => { answered = true }, () => {})
  const [copy] = await readCopies([copyKey(ws)]) as [BootData | undefined]
  if (!copy || answered) return answered
  assumed = copy.me.id
  apply(copy, true)
  return true
}
